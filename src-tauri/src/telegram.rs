//! Bot do Telegram dentro do app: avisos (mesmo texto do Mac) e comandos sobre o mesmo banco.
//! O roteador (`handle_update`, `handle_command`, `handle_callback`) é puro sobre `&Connection`; a rede fica em
//! `call`/`send` e no laço `run`. Nunca logar a URL da API: ela leva o token (`without_url`).
use crate::fmt::brl;
use crate::model::{Kind, Monitor};
use crate::{commands, db, notify, places};
use anyhow::{anyhow, Result};
use rusqlite::Connection;
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::watch;

pub const K_TOKEN: &str = "telegram_token";
pub const K_CHAT: &str = "telegram_chat_id";
pub const K_CHAT_NAME: &str = "telegram_chat_name";
pub const K_NOTIFY: &str = "telegram_notify";
pub const K_CODE: &str = "telegram_link_code";

#[derive(Debug, Clone, PartialEq)]
pub enum Button { Url(String, String), Callback(String, String) }

/// Texto puro (sem parse_mode) e uma linha de botões.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Msg { pub text: String, pub buttons: Vec<Button> }

impl Msg {
    fn text(t: impl Into<String>) -> Msg { Msg { text: t.into(), buttons: vec![] } }
}

/// O que o app faz depois de responder.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Effect { None, Reload, RefreshAll, Created(i64) }

#[derive(Debug, Clone, PartialEq)]
pub struct Reply { pub msg: Msg, pub effect: Effect }

fn reply(t: impl Into<String>) -> Reply { Reply { msg: Msg::text(t), effect: Effect::None } }

pub const HELP: &str = "Comandos:
/monitores — o que está sendo monitorado
/resumo — o que mudou nas últimas 24h
/atualizar — checa os preços agora
/pausar <id> e /retomar <id>
/novo <origem> <destino> — ex.: /novo floripa rio
/apagar <id>";

const PRIVATE: &str = "Este bot é particular.";
const NOVO_USO: &str = "Não entendi a rota. Exemplos: /novo floripa rio · /novo FLN GIG. Pra mandar só o destino (/novo bogotá), escolha o aeroporto de origem nos Ajustes do app.";

fn owner(c: &Connection) -> Result<Option<i64>> {
    Ok(db::get_setting(c, K_CHAT)?.and_then(|v| v.parse().ok()))
}

/// Código secreto do link `t.me/<bot>?start=<código>`; criado na primeira vez que os Ajustes pedem.
pub fn link_code(c: &Connection) -> Result<String> {
    if let Some(k) = db::get_setting(c, K_CODE)?.filter(|k| !k.is_empty()) { return Ok(k) }
    let mut b = [0u8; 12];
    std::io::Read::read_exact(&mut std::fs::File::open("/dev/urandom")?, &mut b)?;
    let k = b.iter().fold(String::new(), |mut k, x| { use std::fmt::Write; let _ = write!(k, "{x:02x}"); k });
    db::set_setting(c, K_CODE, &k)?;
    Ok(k)
}

/// Mensagem de um chat: vincula só com `/start <código>` vindo de conversa particular (id positivo; grupo é
/// negativo), recusa outros chats, senão roteia o comando. Sem o código, qualquer um que achasse o bot virava dono.
pub fn handle_update(c: &Connection, chat: i64, chat_name: &str, text: &str) -> Result<Reply> {
    let (cmd, arg) = split(text);
    match owner(c)? {
        None if cmd == "/start" && chat > 0 && !arg.is_empty()
            && db::get_setting(c, K_CODE)?.is_some_and(|k| !k.is_empty() && k == arg) => {
            db::set_setting(c, K_CHAT, &chat.to_string())?;
            db::set_setting(c, K_CHAT_NAME, chat_name)?;
            c.execute("DELETE FROM settings WHERE key=?", [K_CODE])?;
            Ok(Reply { msg: Msg::text(format!("Pronto, os avisos do Viagens chegam aqui.\n\n{HELP}")), effect: Effect::Reload })
        }
        None => Ok(reply("Pra ligar este bot ao app, abra o link que aparece em Ajustes › Telegram, no Viagens.")),
        Some(o) if o != chat => Ok(reply(PRIVATE)),
        Some(_) => handle_command(c, text),
    }
}

/// "/pausar@bot 3" -> ("/pausar", "3").
fn split(text: &str) -> (String, &str) {
    let t = text.trim();
    let (head, arg) = t.split_once(char::is_whitespace).unwrap_or((t, ""));
    let cmd = head.split('@').next().unwrap_or("").to_lowercase();
    (cmd, arg.trim())
}

fn find(c: &Connection, arg: &str) -> Result<std::result::Result<Monitor, String>> {
    let Ok(id) = arg.trim_start_matches('#').parse::<i64>() else {
        return Ok(Err("Faltou o número do monitor. Mande /monitores pra ver os números.".into()));
    };
    Ok(db::list_monitors(c, None)?.into_iter().find(|m| m.id == id)
        .ok_or(format!("Não achei o monitor #{id}. Mande /monitores pra ver os números.")))
}

/// Comandos do dono (o vínculo já foi checado).
pub fn handle_command(c: &Connection, text: &str) -> Result<Reply> {
    let (cmd, arg) = split(text);
    Ok(match cmd.as_str() {
        "/monitores" => reply(monitors_text(c)?),
        "/resumo" => reply(match notify::summary_for(c)? {
            Some((t, b)) => format!("{t}\n{b}"),
            None => "Nada mudou nas últimas 24h.".into(),
        }),
        "/atualizar" => {
            let n = db::unpaused_ids(c)?.len();
            Reply { msg: Msg::text(format!("Atualizando {n} {}…", if n == 1 { "monitor" } else { "monitores" })), effect: Effect::RefreshAll }
        }
        "/pausar" | "/retomar" => match find(c, arg)? {
            Err(e) => reply(e),
            Ok(m) => {
                let paused = cmd == "/pausar";
                let title = m.title.clone();
                db::update_monitor(c, &Monitor { paused, ..m })?;
                Reply { msg: Msg::text(format!("{}: {title}", if paused { "Pausado" } else { "Retomado" })), effect: Effect::Reload }
            }
        },
        "/novo" => match places::parse_route(arg, db::get_setting(c, commands::K_HOME)?.as_deref()) {
            None => reply(NOVO_USO),
            Some((from, to)) => {
                let today = chrono::Local::now().date_naive();
                let (a, b) = (today + chrono::Duration::days(1), today + chrono::Duration::days(90));
                let title = format!("{} → {}", from.code, to.code);
                // Período padrão: próximos 90 dias, 6 a 8 dias de viagem (janela longa = só quartas, 7 dias, no worker).
                let id = db::insert_monitor(c, &Monitor {
                    id: 0, trip_id: None, kind: Kind::Flight, title: title.clone(), limit_pp: None, paused: false, bought: None,
                    params: json!({"origin": from.code, "destination": to.code, "adults": 1,
                                   "window": {"from": a.to_string(), "to": b.to_string()}, "durations": [6, 7, 8]}),
                })?;
                Reply {
                    msg: Msg::text(format!("Monitorando {title} (#{id}): {} → {}, saídas nos próximos 90 dias. A primeira busca já começou.",
                        from.city, to.city)),
                    effect: Effect::Created(id),
                }
            }
        },
        "/apagar" => match find(c, arg)? {
            Err(e) => reply(e),
            Ok(m) => Reply {
                msg: Msg { text: format!("Apagar #{} {}?", m.id, m.title), buttons: vec![
                    Button::Callback("Apagar".into(), format!("apagar:{}", m.id)),
                    Button::Callback("Cancelar".into(), "cancelar".into()),
                ] },
                effect: Effect::None,
            },
        },
        _ => reply(HELP),
    })
}

/// Botões do /apagar.
pub fn handle_callback(c: &Connection, chat: i64, data: &str) -> Result<Reply> {
    if owner(c)? != Some(chat) { return Ok(reply(PRIVATE)) }
    if let Some(id) = data.strip_prefix("apagar:") {
        return Ok(match find(c, id)? {
            Err(e) => reply(e),
            Ok(m) => {
                db::archive_monitor(c, m.id)?;
                Reply { msg: Msg::text(format!("Apagado: {}", m.title)), effect: Effect::Reload }
            }
        });
    }
    Ok(reply("Ok, não apaguei."))
}

/// Viagens e avulsos, um monitor por linha: "#3 FLN → GIG · R$ 740 · pausado".
fn monitors_text(c: &Connection) -> Result<String> {
    let monitors = db::list_monitors(c, None)?;
    if monitors.is_empty() { return Ok("Nada sendo monitorado. Crie um com /novo floripa rio.".into()) }
    let mut groups: Vec<(String, Vec<&Monitor>)> = db::list_trips(c)?.into_iter()
        .map(|t| (t.name, monitors.iter().filter(|m| m.trip_id == Some(t.id)).collect())).collect();
    groups.push(("Avulsos".into(), monitors.iter().filter(|m| m.trip_id.is_none()).collect()));
    let mut out = vec![];
    for (name, ms) in groups.into_iter().filter(|(_, ms)| !ms.is_empty()) {
        let mut lines = vec![name];
        for m in ms {
            let r = commands::row(c, m)?;
            let price = r.price_pp.map_or("sem preço ainda".into(), |p| {
                if m.kind == Kind::Hotel { format!("{} por noite", brl(p)) } else { brl(p) }
            });
            let mut parts = vec![format!("#{} {}", m.id, m.title), price];
            if let Some(b) = &m.bought { parts[1] = format!("comprado por {}", brl(b.paid_total)) }
            if m.paused { parts.push("pausado".into()) }
            if r.status == "error" { parts.push("erro".into()) }
            lines.push(parts.join(" · "));
        }
        out.push(lines.join("\n"));
    }
    // shortcut: uma mensagem só (limite de 4096 caracteres do Telegram); dividir se passar de ~60 monitores
    Ok(out.join("\n\n"))
}

// ---- configuração e estado ----

/// Pra onde mandar os avisos: token + conversa vinculada + interruptor ligado.
#[derive(Debug, Clone, PartialEq)]
pub struct Target { pub token: String, pub chat: i64 }

pub fn target(c: &Connection) -> Result<Option<Target>> {
    let token = db::get_setting(c, K_TOKEN)?.unwrap_or_default();
    let on = db::get_setting(c, K_NOTIFY)?.is_none_or(|v| v != "0");
    Ok(match (token.is_empty(), owner(c)?, on) {
        (false, Some(chat), true) => Some(Target { token, chat }),
        _ => None,
    })
}

/// Token do BotFather: "<número>:<letras, números, _ e ->". Vai na URL, então nada além disso.
pub fn valid_token(t: &str) -> bool {
    t.split_once(':').is_some_and(|(id, rest)| {
        !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit())
            && !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    })
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Status { pub state: &'static str, pub bot: Option<String> } // off | connecting | ok | invalid | offline

#[derive(Debug, Serialize)]
pub struct Info { pub token_tail: Option<String>, pub state: &'static str, pub bot: Option<String>, pub chat: Option<String>,
                  pub link: Option<String> }

pub fn info(c: &Connection, st: &Status) -> Result<Info> {
    let token = db::get_setting(c, K_TOKEN)?.filter(|t| !t.is_empty());
    let tail = token.map(|t| t.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect());
    let chat = owner(c)?.map(|_| db::get_setting(c, K_CHAT_NAME)).transpose()?.flatten();
    let link = match (&chat, &st.bot) {
        (None, Some(bot)) => Some(format!("https://t.me/{}?start={}", bot.trim_start_matches('@'), link_code(c)?)),
        _ => None,
    };
    Ok(Info { token_tail: tail, state: st.state, bot: st.bot.clone(), chat, link })
}

/// Grava o token (vazio desliga). Token novo é outro bot: a conversa precisa de um /start de novo.
pub fn save_token(c: &Connection, token: &str) -> Result<()> {
    let token = token.trim();
    if !token.is_empty() && !valid_token(token) { return Err(anyhow!("Token inválido")) }
    if db::get_setting(c, K_TOKEN)?.unwrap_or_default() != token { clear_chat(c)? }
    db::set_setting(c, K_TOKEN, token)
}

pub fn clear_chat(c: &Connection) -> Result<()> {
    c.execute("DELETE FROM settings WHERE key IN (?,?,?)", [K_CHAT, K_CHAT_NAME, K_CODE])?;
    Ok(())
}

/// Corpo do sendMessage.
pub fn message_body(chat: i64, m: &Msg) -> Value {
    let mut b = json!({"chat_id": chat, "text": m.text, "disable_web_page_preview": true});
    if !m.buttons.is_empty() {
        let row: Vec<Value> = m.buttons.iter().map(|b| match b {
            Button::Url(t, u) => json!({"text": t, "url": u}),
            Button::Callback(t, d) => json!({"text": t, "callback_data": d}),
        }).collect();
        b["reply_markup"] = json!({"inline_keyboard": [row]});
    }
    b
}

/// Aviso do Mac -> mensagem: título, corpo e o botão "Abrir" da oferta.
pub fn alert(title: &str, body: &str, link: Option<&str>) -> Msg {
    Msg {
        text: if body.is_empty() { title.to_string() } else { format!("{title}\n{body}") },
        buttons: link.filter(|l| l.starts_with("http")).map(|l| Button::Url("Abrir".into(), l.into())).into_iter().collect(),
    }
}

// ---- rede ----

#[derive(Debug)]
enum ApiErr { Unauthorized, Other(String) }

impl std::fmt::Display for ApiErr {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self { ApiErr::Unauthorized => write!(f, "token recusado"), ApiErr::Other(e) => write!(f, "{e}") }
    }
}

fn client() -> &'static reqwest::Client {
    static C: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    C.get_or_init(reqwest::Client::new)
}

async fn call(token: &str, method: &str, body: &Value, timeout: Duration) -> std::result::Result<Value, ApiErr> {
    let res = client().post(format!("https://api.telegram.org/bot{token}/{method}")).json(body).timeout(timeout).send().await
        .map_err(|e| ApiErr::Other(e.without_url().to_string()))?;
    let code = res.status().as_u16();
    let v: Value = res.json().await.map_err(|e| ApiErr::Other(e.without_url().to_string()))?;
    match code {
        401 | 404 => Err(ApiErr::Unauthorized),
        _ if v["ok"] == true => Ok(v["result"].clone()),
        _ => Err(ApiErr::Other(format!("{method} {code}: {}", v["description"].as_str().unwrap_or("")))),
    }
}

pub async fn send(token: &str, chat: i64, m: &Msg) -> Result<()> {
    call(token, "sendMessage", &message_body(chat, m), Duration::from_secs(15)).await.map(|_| ()).map_err(|e| anyhow!("{e}"))
}

/// Envio em segundo plano: falha só vai pro log, nunca volta pra quem avisou.
pub fn spawn_send(t: Target, m: Msg) {
    tauri::async_runtime::spawn(async move {
        if let Err(e) = send(&t.token, t.chat, &m).await { eprintln!("telegram: {e}") }
    });
}

/// Estado do bot gerenciado pelo Tauri: o token atual (o laço reinicia quando muda) e a conexão.
pub struct Bot { tx: watch::Sender<String>, status: Mutex<Status> }

impl Bot {
    pub fn status(&self) -> Status { self.status.lock().map(|s| s.clone()).unwrap_or(Status { state: "off", bot: None }) }
    fn set(&self, state: &'static str, bot: Option<String>) {
        if let Ok(mut s) = self.status.lock() { *s = Status { state, bot } }
    }
    pub fn set_token(&self, token: &str) { self.tx.send_replace(token.to_string()); }
}

/// Cria o bot e sobe o laço (uma task só, pra sempre): token vazio espera; token novo cancela o long poll e recomeça.
pub fn start(app: &AppHandle, db: commands::Db, token: String) -> Arc<Bot> {
    let (tx, rx) = watch::channel(token);
    let bot = Arc::new(Bot { tx, status: Mutex::new(Status { state: "off", bot: None }) });
    let (b, app) = (bot.clone(), app.clone());
    tauri::async_runtime::spawn(async move { run(app, db, b, rx).await });
    bot
}

async fn run(app: AppHandle, db: commands::Db, bot: Arc<Bot>, mut rx: watch::Receiver<String>) {
    loop {
        let token = rx.borrow_and_update().clone();
        if token.is_empty() {
            bot.set("off", None);
        } else {
            tokio::select! {
                _ = poll(&app, &db, &bot, &token) => {} // só volta com token recusado: espera outro
                r = rx.changed() => { if r.is_err() { return } continue }
            }
        }
        if rx.changed().await.is_err() { return }
    }
}

/// Espera com backoff 5 s -> 60 s; loga só a primeira falha da sequência.
async fn backoff(bot: &Bot, wait: &mut u64, e: &ApiErr) {
    if *wait == 5 { eprintln!("telegram: {e}") }
    bot.set("offline", None);
    tokio::time::sleep(Duration::from_secs(*wait)).await;
    *wait = (*wait * 2).min(60);
}

async fn poll(app: &AppHandle, db: &commands::Db, bot: &Bot, token: &str) {
    bot.set("connecting", None);
    let mut wait = 5;
    let name = loop {
        match call(token, "getMe", &json!({}), Duration::from_secs(15)).await {
            Ok(me) => break me["username"].as_str().map(|u| format!("@{u}")),
            Err(ApiErr::Unauthorized) => return bot.set("invalid", None),
            Err(e) => backoff(bot, &mut wait, &e).await,
        }
    };
    bot.set("ok", name.clone());
    let mut offset = 0i64;
    loop {
        let body = json!({"offset": offset, "timeout": 50, "allowed_updates": ["message", "callback_query"]});
        match call(token, "getUpdates", &body, Duration::from_secs(65)).await {
            Ok(updates) => {
                if wait != 5 { bot.set("ok", name.clone()); wait = 5; }
                for u in updates.as_array().into_iter().flatten() {
                    offset = offset.max(u["update_id"].as_i64().unwrap_or(0) + 1);
                    on_update(app, db, token, u).await;
                }
            }
            Err(ApiErr::Unauthorized) => return bot.set("invalid", None),
            Err(e) => backoff(bot, &mut wait, &e).await,
        }
    }
}

fn chat_name(chat: &Value) -> String {
    if let Some(t) = chat["title"].as_str() { return t.into() }
    let name = [chat["first_name"].as_str(), chat["last_name"].as_str()].into_iter().flatten().collect::<Vec<_>>().join(" ");
    if name.is_empty() { chat["username"].as_str().unwrap_or("Telegram").into() } else { name }
}

async fn on_update(app: &AppHandle, db: &commands::Db, token: &str, u: &Value) {
    let (chat, r) = if let Some(q) = u.get("callback_query") {
        let _ = call(token, "answerCallbackQuery", &json!({"callback_query_id": q["id"]}), Duration::from_secs(15)).await;
        let chat = q["message"]["chat"]["id"].as_i64().unwrap_or(0);
        let data = q["data"].as_str().unwrap_or("");
        (chat, locked(db, |c| handle_callback(c, chat, data)))
    } else if let Some(m) = u.get("message") {
        let chat = m["chat"]["id"].as_i64().unwrap_or(0);
        let (name, text) = (chat_name(&m["chat"]), m["text"].as_str().unwrap_or(""));
        (chat, locked(db, |c| handle_update(c, chat, &name, text)))
    } else {
        return;
    };
    let r = r.unwrap_or_else(|e| { eprintln!("telegram: {e}"); reply("Deu erro aqui no app. Tenta de novo.") });
    if let Err(e) = send(token, chat, &r.msg).await { eprintln!("telegram: {e}") }
    match r.effect {
        Effect::None => {}
        Effect::Reload => { let _ = app.emit("round-finished", ()); }
        Effect::RefreshAll => crate::refresh_all(app),
        Effect::Created(id) => {
            app.state::<crate::scheduler::Scheduler>().enqueue(vec![id]);
            let _ = app.emit("round-finished", ());
        }
    }
}

/// Trava o banco só durante `f` (síncrono): nunca atravessa um await.
fn locked<T>(db: &commands::Db, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
    let c = db.lock().map_err(|e| anyhow!("{e}"))?;
    f(&c)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{CheckStatus, OfferRow};

    const ME: i64 = 111;
    const OTHER: i64 = 222;

    fn start(c: &Connection) -> String { format!("/start {}", link_code(c).unwrap()) }
    fn linked() -> Connection {
        let c = db::seeded_db();
        handle_update(&c, ME, "Adriano", &start(&c)).unwrap();
        c
    }
    fn first(c: &Connection) -> Monitor { db::list_monitors(c, None).unwrap().remove(0) }

    #[test]
    fn start_vincula_o_primeiro_e_recusa_os_outros() {
        let c = db::seeded_db();
        let ask = handle_update(&c, ME, "Adriano", "/monitores").unwrap();
        assert!(ask.msg.text.contains("Ajustes › Telegram"));
        let code = start(&c);
        // sem código, com código errado ou vindo de grupo (id negativo): não liga
        for (chat, t) in [(ME, "/start".to_string()), (ME, "/start errado".into()), (-5, code.clone())] {
            assert_eq!(handle_update(&c, chat, "X", &t).unwrap(), ask);
        }
        assert_eq!(owner(&c).unwrap(), None);
        let r = handle_update(&c, ME, "Adriano", &code).unwrap();
        assert!(r.msg.text.contains("/monitores"));
        assert_eq!(r.effect, Effect::Reload);
        assert_eq!(db::get_setting(&c, K_CHAT).unwrap().as_deref(), Some("111"));
        assert_eq!(db::get_setting(&c, K_CHAT_NAME).unwrap().as_deref(), Some("Adriano"));
        for t in ["/start", "/monitores", "/apagar 1", "oi"] {
            assert_eq!(handle_update(&c, OTHER, "X", t).unwrap(), reply(PRIVATE));
        }
        assert_eq!(handle_callback(&c, OTHER, "apagar:1").unwrap(), reply(PRIVATE));
        assert_eq!(db::list_monitors(&c, None).unwrap().len(), 13);
        assert!(handle_update(&c, ME, "Adriano", "/start").unwrap().msg.text.starts_with("Comandos:"));
        assert_eq!(db::get_setting(&c, K_CODE).unwrap(), None); // o código usado não serve de novo
        clear_chat(&c).unwrap(); // "trocar": código novo
        let novo = start(&c);
        assert_ne!(novo, code);
        assert_eq!(handle_update(&c, OTHER, "Outro", &code).unwrap(), ask);
        handle_update(&c, OTHER, "Outro", &novo).unwrap();
        assert_eq!(owner(&c).unwrap(), Some(OTHER));
    }

    #[test]
    fn texto_livre_e_comando_desconhecido_mostram_ajuda() {
        let c = linked();
        assert_eq!(handle_update(&c, ME, "", "oi, tudo bem?").unwrap(), reply(HELP));
        assert_eq!(handle_update(&c, ME, "", "/xyz").unwrap(), reply(HELP));
    }

    #[test]
    fn monitores_lista_por_viagem_com_preco_e_status() {
        let c = linked();
        let m = first(&c);
        let k = db::start_check(&c, m.id).unwrap();
        let offer = OfferRow { option_key: Some("k".into()), price_pp: Some(1740), price_total: None, summary: String::new(),
            details: json!({}), link: None, sold_out: false };
        db::finish_check(&c, k, CheckStatus::Ok, None, &[offer], None).unwrap();
        let k2 = db::start_check(&c, m.id).unwrap();
        db::finish_check(&c, k2, CheckStatus::Error, Some("x"), &[], None).unwrap();
        db::update_monitor(&c, &Monitor { paused: true, ..first(&c) }).unwrap();
        let t = handle_update(&c, ME, "", "/monitores@viagens_bot").unwrap().msg.text;
        assert!(t.starts_with(&format!("Argentina\n#{} FLN → AEP · R$ 1.740 · pausado · erro\n", m.id)), "{t}");
        assert!(t.contains("\n\nAvulsos\n#13 Cruzeiros fevereiro · sem preço ainda"), "{t}");
        let empty = db::test_db();
        assert!(handle_command(&empty, "/monitores").unwrap().msg.text.starts_with("Nada sendo monitorado"));
    }

    #[test]
    fn monitores_hospedagem_por_noite() {
        let c = db::test_db();
        let id = db::insert_monitor(&c, &Monitor { id: 0, trip_id: None, kind: Kind::Hotel, title: "Palermo, Buenos Aires".into(),
            params: json!({"place":"Palermo, Buenos Aires","checkin":"2027-04-21","checkout":"2027-04-28"}), limit_pp: None, paused: false, bought: None }).unwrap();
        let k = db::start_check(&c, id).unwrap();
        let offer = OfferRow { option_key: Some("hotel|A|2027-04-21|7".into()), price_pp: Some(412), price_total: Some(2884),
            summary: String::new(), details: json!({}), link: None, sold_out: false };
        db::finish_check(&c, k, CheckStatus::Ok, None, &[offer], None).unwrap();
        assert_eq!(handle_command(&c, "/monitores").unwrap().msg.text, format!("Avulsos\n#{id} Palermo, Buenos Aires · R$ 412 por noite"));
    }

    #[test]
    fn pausar_retomar_e_id_inexistente() {
        let c = linked();
        let m = first(&c);
        let r = handle_update(&c, ME, "", &format!("/pausar #{}", m.id)).unwrap();
        assert_eq!(r, Reply { msg: Msg::text("Pausado: FLN → AEP"), effect: Effect::Reload });
        assert!(first(&c).paused);
        assert_eq!(handle_update(&c, ME, "", &format!("/retomar {}", m.id)).unwrap().msg.text, "Retomado: FLN → AEP");
        assert!(!first(&c).paused);
        assert_eq!(handle_command(&c, "/pausar 999").unwrap(),
            reply("Não achei o monitor #999. Mande /monitores pra ver os números."));
        assert!(handle_command(&c, "/retomar").unwrap().msg.text.starts_with("Faltou o número"));
    }

    #[test]
    fn apagar_pede_confirmacao_e_arquiva_no_botao() {
        let c = linked();
        let m = first(&c);
        let r = handle_update(&c, ME, "", &format!("/apagar {}", m.id)).unwrap();
        assert_eq!(r.msg.text, format!("Apagar #{} FLN → AEP?", m.id));
        assert_eq!(r.msg.buttons[0], Button::Callback("Apagar".into(), format!("apagar:{}", m.id)));
        assert_eq!(r.effect, Effect::None);
        assert_eq!(db::list_monitors(&c, None).unwrap().len(), 13); // ainda não apagou
        assert_eq!(handle_callback(&c, ME, "cancelar").unwrap(), reply("Ok, não apaguei."));
        let r = handle_callback(&c, ME, &format!("apagar:{}", m.id)).unwrap();
        assert_eq!(r, Reply { msg: Msg::text("Apagado: FLN → AEP"), effect: Effect::Reload });
        assert_eq!(db::list_monitors(&c, None).unwrap().len(), 12);
        assert!(handle_callback(&c, ME, &format!("apagar:{}", m.id)).unwrap().msg.text.starts_with("Não achei"));
        assert!(handle_command(&c, "/apagar 999").unwrap().msg.text.starts_with("Não achei o monitor #999"));
    }

    #[test]
    fn novo_cria_avulso_com_periodo_padrao() {
        let c = linked();
        let r = handle_update(&c, ME, "", "/novo floripa rio").unwrap();
        let Effect::Created(id) = r.effect else { panic!("{r:?}") };
        assert!(r.msg.text.starts_with(&format!("Monitorando FLN → RIO (#{id}): Florianópolis → Rio de Janeiro")), "{}", r.msg.text);
        let m = db::list_monitors(&c, None).unwrap().into_iter().find(|m| m.id == id).unwrap();
        assert_eq!((m.trip_id, m.kind, m.title.as_str(), m.paused), (None, Kind::Flight, "FLN → RIO", false));
        assert_eq!(m.params["durations"], json!([6, 7, 8]));
        let today = chrono::Local::now().date_naive().to_string();
        assert!(m.params["window"]["from"].as_str().unwrap() > today.as_str());
        assert!(m.params["window"]["to"].as_str().unwrap() > m.params["window"]["from"].as_str().unwrap());
        for bad in ["/novo", "/novo xyzzy", "/novo floripa", "/novo bogota"] { // bogotá sozinho: sem origem nos Ajustes
            assert_eq!(handle_command(&c, bad).unwrap(), reply(NOVO_USO));
        }
        db::set_setting(&c, commands::K_HOME, "GRU").unwrap();
        assert!(handle_command(&c, "/novo bogota").unwrap().msg.text.starts_with("Monitorando GRU → BOG"));
    }

    #[test]
    fn atualizar_e_resumo() {
        let c = linked();
        assert_eq!(handle_command(&c, "/atualizar").unwrap(),
            Reply { msg: Msg::text("Atualizando 13 monitores…"), effect: Effect::RefreshAll });
        assert_eq!(handle_command(&c, "/resumo").unwrap(), reply("Nada mudou nas últimas 24h."));
        let m = first(&c);
        let k = db::start_check(&c, m.id).unwrap();
        db::insert_changes(&c, &[crate::model::Change { id: None, monitor_id: m.id, check_id: k, option_key: None,
            kind: crate::model::ChangeKind::Down, old_pp: Some(800), new_pp: Some(740), at: db::now(), notified_at: None }]).unwrap();
        assert_eq!(handle_command(&c, "/resumo").unwrap().msg.text, "Ontem: 1 caiu, 12 iguais\nMaior queda: R$ 60. Toque pra ver o resumo.");
    }

    #[test]
    fn alvo_token_e_formatacao() {
        let c = db::seeded_db();
        assert!(target(&c).unwrap().is_none());
        assert!(save_token(&c, "abc").is_err());
        assert!(save_token(&c, "123:abc/../x").is_err());
        save_token(&c, " 123456:AA-fake_TOKEN ").unwrap();
        assert!(target(&c).unwrap().is_none()); // falta o /start
        let i = info(&c, &Status { state: "ok", bot: Some("@viagens_bot".into()) }).unwrap();
        assert_eq!(i.link, Some(format!("https://t.me/viagens_bot?start={}", link_code(&c).unwrap())));
        handle_update(&c, ME, "Adriano", &start(&c)).unwrap();
        assert_eq!(target(&c).unwrap(), Some(Target { token: "123456:AA-fake_TOKEN".into(), chat: ME }));
        let i = info(&c, &Status { state: "ok", bot: Some("@viagens_bot".into()) }).unwrap();
        assert_eq!((i.token_tail.as_deref(), i.chat.as_deref()), (Some("OKEN"), Some("Adriano")));
        db::set_setting(&c, K_NOTIFY, "0").unwrap();
        assert!(target(&c).unwrap().is_none());
        db::set_setting(&c, K_NOTIFY, "1").unwrap();
        save_token(&c, "123456:AA-fake_TOKEN").unwrap(); // mesmo token: mantém a conversa
        assert!(target(&c).unwrap().is_some());
        save_token(&c, "999:outro").unwrap(); // outro bot: precisa de /start de novo
        assert!(target(&c).unwrap().is_none());
        save_token(&c, "").unwrap();
        assert!(info(&c, &Status { state: "off", bot: None }).unwrap().token_tail.is_none());

        let m = alert("FLN → GIG caiu R$ 40: R$ 740", "ESL Rio 2027", Some("https://x.test/o"));
        assert_eq!(message_body(ME, &m), json!({"chat_id": ME, "text": "FLN → GIG caiu R$ 40: R$ 740\nESL Rio 2027",
            "disable_web_page_preview": true,
            "reply_markup": {"inline_keyboard": [[{"text": "Abrir", "url": "https://x.test/o"}]]}}));
        assert_eq!(message_body(ME, &alert("t", "", None)), json!({"chat_id": ME, "text": "t", "disable_web_page_preview": true}));
    }
}
