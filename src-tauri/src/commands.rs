//! Comandos Tauri. A montagem dos dados fica em funções que recebem `&Connection` (testáveis sem Tauri);
//! os `#[tauri::command]` só travam o banco e chamam.
use crate::db;
use crate::fmt::{brl, intervalo, noites};
use crate::model::*;
use crate::{notify, telegram};
use crate::scheduler::Scheduler;
use anyhow::{anyhow, Result};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

pub type Db = Arc<Mutex<Connection>>;

#[derive(Debug, Serialize)]
pub struct Sidebar { pub summary_count: usize, pub trips: Vec<TripItem>, pub standalone: Vec<MonitorItem> }

#[derive(Debug, Serialize)]
pub struct TripItem { pub id: i64, pub name: String, pub count: usize, pub trend: &'static str }

/// `count`: opções com preço no cruzeiro, 1 na passagem.
#[derive(Debug, Serialize)]
pub struct MonitorItem { pub id: i64, pub kind: Kind, pub title: String, pub count: usize, pub trend: &'static str, pub paused: bool, pub bought: bool }

#[derive(Debug, Serialize)]
pub struct TripView { pub trip: Trip, pub monitors: Vec<MonitorRowData>, pub total: Option<TripTotal> }

/// `missing`: tipos com monitor ativo mas sem preço ainda (o total está incompleto).
#[derive(Debug, Serialize)]
pub struct TripTotal { pub total: i64, pub parts: Vec<TotalPart>, pub missing: Vec<Kind> }

#[derive(Debug, Serialize, PartialEq)]
pub struct TotalPart { pub kind: Kind, pub title: String, pub price: i64, pub bought: bool }

#[derive(Debug, Clone, Serialize)]
pub struct Badge { pub kind: &'static str, pub text: String }

#[derive(Debug, Serialize)]
pub struct MonitorRowData {
    pub id: i64,
    pub kind: Kind,
    pub title: String,
    pub subtitle: String,
    pub price_pp: Option<i64>,
    /// Hospedagem: total da estadia do mais barato (price_pp é por noite).
    pub price_total: Option<i64>,
    pub badge: Option<Badge>,
    pub status: &'static str, // ok | loading | error
    pub error: Option<String>,
    pub last_ok_at: Option<String>,
    pub paused: bool,
    pub bought: Option<Bought>,
}

#[derive(Debug, Serialize)]
pub struct MonitorDetail {
    pub monitor: Monitor,
    pub price: Option<i64>,
    pub last_change: Option<Change>,
    pub daily: Vec<(String, i64)>,
    pub options_today: Vec<OfferRow>,
    pub changes: Vec<Change>, // mais nova primeiro
    pub checks_count: i64,
    pub since: Option<String>,
    pub status: &'static str, // ok | loading | error (última checagem)
}

#[derive(Debug, Serialize)]
pub struct ChangeRow {
    pub monitor_id: i64,
    pub kind: ChangeKind,
    pub title: String,
    pub subtitle: String,
    pub badge: Badge,
    pub new_pp: Option<i64>,
    pub old_pp: Option<i64>,
    pub at: String,
}

#[derive(Debug, Serialize)]
pub struct Summary { pub down: usize, pub up: usize, pub equal: usize, pub changes: Vec<ChangeRow>, pub source_alerts: Vec<String> }

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct Settings {
    pub interval_hours: i64,
    pub summary_hour: i64,
    /// Só leitura (RFC 3339); o agendador grava, set_settings ignora.
    #[serde(default)]
    pub last_round_at: Option<String>,
    /// "Abrir quando eu ligar o Mac": ligado por padrão; um "desligado" do usuário fica gravado.
    #[serde(default = "on")]
    pub open_at_login: bool,
    /// "Mandar avisos no Telegram": ligado por padrão.
    #[serde(default = "on")]
    pub telegram_notify: bool,
    /// Aeroporto ou cidade de origem (código): sugerido nos voos novos e no "/novo <destino>". Vazio = sem.
    #[serde(default)]
    pub home_airport: Option<String>,
}

fn on() -> bool { true }

fn since_24h() -> String {
    (chrono::Local::now() - chrono::Duration::hours(24)).format("%Y-%m-%dT%H:%M:%S").to_string()
}

fn monitor(c: &Connection, id: i64) -> Result<Monitor> {
    db::list_monitors(c, None)?.into_iter().find(|m| m.id == id).ok_or_else(|| anyhow!("Monitor {id} não existe"))
}

/// Última checagem ok/empty com suas ofertas.
fn last_ok(c: &Connection, id: i64) -> Result<Option<(Check, Vec<OfferRow>)>> {
    Ok(db::recent_ok_offers(c, id, i64::MAX, 1)?.pop())
}

fn cheapest(offers: &[OfferRow]) -> Option<&OfferRow> {
    offers.iter().filter(|o| o.price_pp.is_some()).min_by_key(|o| o.price_pp)
}

fn stops_text(d: &Value) -> String {
    match d["stops"].as_i64().unwrap_or(0) {
        0 => "direto".into(),
        1 => match d["via"].get(0).and_then(Value::as_str) {
            Some(v) => format!("1 parada em {v}"),
            None => "1 parada".into(),
        },
        n => format!("{n} paradas"),
    }
}

/// "2 adultos" / "2 adultos e 1 criança".
fn people(p: &Value) -> String {
    let a = p["adults"].as_i64().unwrap_or(2);
    let k = p["children_ages"].as_array().map_or(0, Vec::len);
    let mut s = format!("{a} {}", if a == 1 { "adulto" } else { "adultos" });
    if k > 0 { s += &format!(" e {k} {}", if k == 1 { "criança" } else { "crianças" }) }
    s // sem quartos: o Google Hotels não tem esse campo

}

/// 4.6 -> "nota 4,6".
pub(crate) fn rating_text(d: &Value) -> Option<String> {
    d["rating"].as_f64().map(|r| format!("nota {}", format!("{r:.1}").replace('.', ",")))
}

/// 1.9 -> "1,9 km", 0.41 -> "410 m" (até o ponto de referência da hospedagem).
fn distance_text(d: &Value) -> Option<String> {
    d["distance_km"].as_f64().map(|k| if k < 1.0 { format!("{:.0} m", k * 1000.0) } else { format!("{} km", k.to_string().replace('.', ",")) })
}

/// "06 → 10/05 · Gol · direto · sai 04h35" / "Costa Diadema · 27/02 → 06/03 · A partir de"; sem oferta, os parâmetros.
fn subtitle(m: &Monitor, best: Option<&OfferRow>) -> String {
    let s = |v: &Value, k: &str| v[k].as_str().unwrap_or("").to_string();
    let mut parts: Vec<String> = vec![];
    match (m.kind, best) {
        (Kind::Flight, Some(o)) => {
            let d = &o.details;
            parts.push(intervalo(&s(d, "depart"), &s(d, "return")));
            parts.push(s(d, "airline"));
            parts.push(stops_text(d));
            if let Some(t) = d["depart_time"].as_str() { parts.push(format!("sai {}", t.replace(':', "h"))) }
        }
        (Kind::Flight, None) => {
            parts.extend(notify::dates(m));
            let durs: Vec<i64> = m.params["durations"].as_array().into_iter().flatten().filter_map(Value::as_i64).collect();
            if let (Some(a), Some(b)) = (durs.iter().min(), durs.iter().max()) {
                parts.push(if a == b { format!("{a} dias") } else { format!("{a} a {b} dias") });
            }
        }
        (Kind::Cruise, Some(o)) => {
            let d = &o.details;
            parts.push(s(d, "ship"));
            parts.push(intervalo(&s(d, "embark"), &s(d, "disembark")));
            parts.push(s(d, "cabin"));
        }
        (Kind::Hotel, Some(o)) => {
            let d = &o.details;
            parts.push(intervalo(&s(d, "checkin"), &s(d, "checkout")));
            parts.push(noites(d["nights"].as_i64().unwrap_or(0)));
            parts.push(s(d, "name"));
            parts.extend(distance_text(d).map(|t| format!("{t} de {}", s(&m.params, "near"))));
            parts.extend(rating_text(d));
            parts.push(people(&m.params));
        }
        (Kind::Hotel, None) => {
            parts.extend(notify::hotel_dates(&m.params));
            parts.push(people(&m.params));
        }
        (Kind::Cruise, None) => {
            let p = &m.params;
            let list = |k: &str| p[k].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>();
            let lines: Vec<&str> = list("lines").into_iter()
                .map(|l| match l { "msc" => "MSC", "costa" => "Costa", x => x }).collect();
            parts.push(lines.join(" e "));
            parts.push(list("ports").join(", "));
            let month = s(p, "month");
            if month.len() == 7 { parts.push(format!("{}/{}", &month[5..], &month[..4])) }
        }
    }
    parts.retain(|p| !p.is_empty());
    parts.join(" · ")
}

fn change_badge(ch: &Change) -> Badge {
    let delta = || brl((ch.old_pp.unwrap_or(0) - ch.new_pp.unwrap_or(0)).abs());
    match ch.kind {
        ChangeKind::Down => Badge { kind: "down", text: format!("caiu {}", delta()) },
        ChangeKind::Up => Badge { kind: "up", text: format!("subiu {}", delta()) },
        ChangeKind::SoldOut => Badge { kind: "sold_out", text: "esgotado".into() },
        ChangeKind::First => Badge { kind: "first", text: "1ª cotação".into() },
        ChangeKind::Back => Badge { kind: "first", text: "voltou".into() },
    }
}

/// Mudança mais recente das últimas 24h; senão o selo do limite.
fn badge(changes: &[Change], m: &Monitor, price: Option<i64>) -> Option<Badge> {
    let since = since_24h();
    let recent = changes.iter().rev().take_while(|c| c.at >= since)
        // esgotou uma opção do cruzeiro mas ainda há preço: não é "esgotado"
        .find(|c| !(c.kind == ChangeKind::SoldOut && price.is_some()));
    if let Some(ch) = recent { return Some(change_badge(ch)) }
    match (m.limit_pp, price) {
        (Some(lim), Some(p)) if p <= lim => Some(Badge { kind: "limit", text: format!("abaixo de {}", brl(lim)) }),
        _ => None,
    }
}

fn trend(changes: &[Change]) -> &'static str {
    let n = |k| changes.iter().filter(|c| c.kind == k).count();
    let (down, up) = (n(ChangeKind::Down), n(ChangeKind::Up));
    match down.cmp(&up) {
        std::cmp::Ordering::Greater => "down",
        std::cmp::Ordering::Less => "up",
        std::cmp::Ordering::Equal => "none",
    }
}

/// Situação da última checagem: ("loading", _) rodando, ("error", msg) falhou, senão "ok".
fn latest_status(c: &Connection, id: i64) -> Result<(&'static str, Option<String>)> {
    let latest: Option<(Option<String>, Option<String>)> = c.query_row(
        "SELECT status,error FROM checks WHERE monitor_id=? ORDER BY id DESC LIMIT 1", [id],
        |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    Ok(match latest {
        Some((None, _)) => ("loading", None),
        Some((Some(s), e)) if s == "error" => ("error", e),
        _ => ("ok", None),
    })
}

/// Preço do grupo todo na opção (cruzeiro só traz por pessoa).
fn group_total(m: &Monitor, o: &OfferRow) -> Option<i64> {
    o.price_total.or_else(|| Some(o.price_pp? * m.params["guests"].as_i64().unwrap_or(1)))
}

/// Total da viagem: tudo que foi comprado + o mais barato de cada tipo ainda não comprado. Monitores do mesmo tipo
/// são alternativas (datas ou destinos), não se somam. `None` sem nada comprado e com menos de dois tipos.
pub fn trip_total(c: &Connection, trip_id: i64) -> Result<Option<TripTotal>> {
    let monitors = db::list_monitors(c, Some(trip_id))?;
    let (mut parts, mut missing) = (vec![], vec![]);
    for kind in [Kind::Flight, Kind::Cruise, Kind::Hotel] {
        let of = || monitors.iter().filter(move |m| m.kind == kind);
        let bought: Vec<_> = of().filter_map(|m| m.bought.as_ref()
            .map(|b| TotalPart { kind, title: m.title.clone(), price: b.paid_total, bought: true })).collect();
        if !bought.is_empty() { parts.extend(bought); continue }
        let mut best: Option<TotalPart> = None;
        let mut active = false;
        for m in of().filter(|m| !m.paused) {
            active = true;
            let price = last_ok(c, m.id)?.and_then(|(_, o)| cheapest(&o).and_then(|o| group_total(m, o)));
            if let Some(price) = price.filter(|p| best.as_ref().is_none_or(|b| *p < b.price)) {
                best = Some(TotalPart { kind, title: m.title.clone(), price, bought: false });
            }
        }
        if best.is_none() && active { missing.push(kind) }
        parts.extend(best);
    }
    let shown = !parts.is_empty() && (parts.len() + missing.len() > 1 || parts[0].bought);
    Ok(shown.then(|| TripTotal { total: parts.iter().map(|p| p.price).sum(), parts, missing }))
}

/// Linha do que já foi comprado: datas do monitor (a oferta de hoje não é a que a pessoa comprou) e o valor pago.
fn bought_row(m: &Monitor, b: &Bought, offers: &[OfferRow]) -> MonitorRowData {
    let name = b.option_key.as_deref().map(|k| crate::diff::hotel_name(k).to_string());
    let now = offers.iter().find(|o| b.option_key.is_some() && o.option_key == b.option_key).and_then(|o| o.price_total);
    MonitorRowData {
        id: m.id, kind: m.kind, title: m.title.clone(), price_pp: None, price_total: None, status: "ok", error: None,
        subtitle: name.into_iter().chain([subtitle(m, None)]).collect::<Vec<_>>().join(" · "),
        badge: now.filter(|n| *n < b.paid_total).map(|n| Badge { kind: "down", text: format!("{} mais barato", brl(b.paid_total - n)) }),
        last_ok_at: None, paused: m.paused, bought: Some(b.clone()),
    }
}

pub fn row(c: &Connection, m: &Monitor) -> Result<MonitorRowData> {
    let last = last_ok(c, m.id)?;
    if let Some(b) = &m.bought { return Ok(bought_row(m, b, last.as_ref().map_or(&[], |(_, o)| o.as_slice()))) }
    let offers = last.as_ref().map(|(_, o)| o.as_slice()).unwrap_or(&[]);
    let best = cheapest(offers);
    let price_pp = best.and_then(|o| o.price_pp);
    let (status, error) = latest_status(c, m.id)?;
    Ok(MonitorRowData {
        id: m.id, kind: m.kind, title: m.title.clone(), subtitle: subtitle(m, best), price_pp,
        price_total: best.filter(|_| m.kind == Kind::Hotel).and_then(|o| o.price_total),
        badge: badge(&db::monitor_changes(c, m.id)?, m, price_pp), status, error,
        last_ok_at: last.and_then(|(k, _)| k.finished_at), paused: m.paused, bought: None,
    })
}

fn changes_24h(c: &Connection) -> Result<Vec<Change>> {
    Ok(db::changes_since(c, &since_24h())?.into_iter().filter(|c| c.kind != ChangeKind::First).collect())
}

pub fn sidebar(c: &Connection) -> Result<Sidebar> {
    let recent = changes_24h(c)?;
    let monitors = db::list_monitors(c, None)?;
    let of = |ids: &[i64]| recent.iter().filter(|ch| ids.contains(&ch.monitor_id)).cloned().collect::<Vec<_>>();
    let trips = db::list_trips(c)?.into_iter().map(|t| {
        let ids: Vec<i64> = monitors.iter().filter(|m| m.trip_id == Some(t.id)).map(|m| m.id).collect();
        TripItem { id: t.id, name: t.name, count: ids.len(), trend: trend(&of(&ids)) }
    }).collect();
    let mut standalone = vec![];
    for m in monitors.iter().filter(|m| m.trip_id.is_none()) {
        let count = match m.kind {
            Kind::Flight => 1,
            Kind::Cruise | Kind::Hotel => last_ok(c, m.id)?.map_or(0, |(_, o)| o.iter().filter(|o| o.price_pp.is_some()).count()),
        };
        standalone.push(MonitorItem { id: m.id, kind: m.kind, title: m.title.clone(), count, trend: trend(&of(&[m.id])), paused: m.paused, bought: m.bought.is_some() });
    }
    Ok(Sidebar { summary_count: recent.len(), trips, standalone })
}

pub fn trip_view(c: &Connection, id: i64) -> Result<TripView> {
    let trip = db::list_trips(c)?.into_iter().find(|t| t.id == id).ok_or_else(|| anyhow!("Viagem {id} não existe"))?;
    let monitors = db::list_monitors(c, Some(id))?.iter().map(|m| row(c, m)).collect::<Result<_>>()?;
    Ok(TripView { trip, monitors, total: trip_total(c, id)? })
}

pub fn standalone(c: &Connection) -> Result<Vec<MonitorRowData>> {
    db::list_monitors(c, None)?.iter().filter(|m| m.trip_id.is_none()).map(|m| row(c, m)).collect()
}

pub fn monitor_detail(c: &Connection, id: i64) -> Result<MonitorDetail> {
    let monitor = monitor(c, id)?;
    let options_today = last_ok(c, id)?.map(|(_, o)| o).unwrap_or_default();
    let mut changes = db::monitor_changes(c, id)?;
    changes.reverse();
    let (checks_count, since) = c.query_row(
        "SELECT count(*), min(started_at) FROM checks WHERE monitor_id=?", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(MonitorDetail {
        price: cheapest(&options_today).and_then(|o| o.price_pp),
        last_change: changes.first().cloned(),
        daily: db::daily_min(c, id, 3650)?,
        status: latest_status(c, id)?.0,
        monitor, options_today, changes, checks_count, since,
    })
}

const PHOTO_EXTS: [&str; 5] = ["png", "jpg", "jpeg", "heic", "webp"];
const PHOTO_MAX: u64 = 30 * 1024 * 1024;

/// Apaga a foto copiada de uma capa `file:<caminho>`, só se ela estiver dentro de `capas` (caminhos canonicalizados):
/// uma foto do usuário apontada à mão no banco nunca é apagada.
fn remove_photo(capas: &Path, cover: Option<&str>) {
    let Some(p) = cover.and_then(|c| c.strip_prefix("file:")).map(Path::new) else { return };
    let (Ok(dir), Ok(file)) = (capas.canonicalize(), p.canonicalize()) else { return };
    if file.parent() == Some(dir.as_path()) && file.is_file() {
        let _ = std::fs::remove_file(file);
    }
}

fn trip_cover(c: &Connection, trip_id: i64) -> Result<Option<String>> {
    c.query_row("SELECT cover FROM trips WHERE id=?", [trip_id], |r| r.get(0))
        .optional()?.ok_or_else(|| anyhow!("Viagem {trip_id} não existe"))
}

/// Grava a capa e apaga a foto copiada que ela substitui.
fn store_cover(c: &Connection, capas: &Path, trip_id: i64, cover: &str) -> Result<()> {
    let old = trip_cover(c, trip_id)?;
    c.execute("UPDATE trips SET cover=? WHERE id=?", rusqlite::params![cover, trip_id])?;
    if old.as_deref() != Some(cover) { remove_photo(capas, old.as_deref()) }
    Ok(())
}

pub fn set_cover(c: &Connection, capas: &Path, trip_id: i64, preset: &str) -> Result<()> {
    if !db::COVERS.contains(&preset) { return Err(anyhow!("Capa {preset} não existe")) }
    store_cover(c, capas, trip_id, preset)
}

/// Copia a foto pra `capas/<trip>-<timestamp>.<ext>` (sem banco: pode demorar, ex. iCloud) e devolve a cópia.
/// Só arquivo comum (symlink não), até 30 MB, com cabeçalho de png/jpg/heic/webp.
pub fn copy_photo(capas: &Path, trip_id: i64, src: &Path) -> Result<PathBuf> {
    let bad = || anyhow!("Escolha uma imagem png, jpg, heic ou webp.");
    let ext = src.extension().and_then(|e| e.to_str()).map(str::to_lowercase)
        .filter(|e| PHOTO_EXTS.contains(&e.as_str())).ok_or_else(bad)?;
    let meta = std::fs::symlink_metadata(src).map_err(|_| bad())?;
    if !meta.is_file() { return Err(bad()) }
    if meta.len() > PHOTO_MAX { return Err(anyhow!("Essa foto é grande demais (máximo 30 MB).")) }
    let mut head = [0u8; 12];
    let n = std::io::Read::read(&mut std::fs::File::open(src)?, &mut head)?;
    let head = &head[..n];
    let image = head.starts_with(b"\x89PNG") || head.starts_with(b"\xFF\xD8\xFF")
        || (head.starts_with(b"RIFF") && head.get(8..12) == Some(b"WEBP")) || head.get(4..8) == Some(b"ftyp");
    if !image { return Err(bad()) }
    std::fs::create_dir_all(capas)?;
    let stamp = chrono::Local::now().format("%Y%m%d%H%M%S%3f");
    // duas trocas no mesmo milissegundo não podem cair no mesmo arquivo (a cópia nova seria apagada como "anterior")
    let dest = (0..).map(|n| capas.join(if n == 0 { format!("{trip_id}-{stamp}.{ext}") } else { format!("{trip_id}-{stamp}-{n}.{ext}") }))
        .find(|p| !p.exists()).expect("nome livre");
    std::fs::copy(src, &dest)?;
    Ok(dest)
}

/// Grava a cópia como capa; se falhar, apaga a cópia.
fn store_photo(c: &Connection, capas: &Path, trip_id: i64, dest: &Path) -> Result<String> {
    let path = dest.to_string_lossy().into_owned();
    if let Err(e) = store_cover(c, capas, trip_id, &format!("file:{path}")) {
        let _ = std::fs::remove_file(dest);
        return Err(e);
    }
    Ok(path)
}

#[cfg(test)]
fn set_cover_photo(c: &Connection, capas: &Path, trip_id: i64, src: &Path) -> Result<String> {
    store_photo(c, capas, trip_id, &copy_photo(capas, trip_id, src)?)
}

/// Salva a viagem; arquivada, a foto copiada dela sai do disco (o resto do histórico fica).
pub fn save_trip(c: &Connection, capas: &Path, t: &Trip) -> Result<()> {
    let old = trip_cover(c, t.id)?;
    db::update_trip(c, t)?;
    if t.archived_at.is_some() { remove_photo(capas, old.as_deref()) }
    Ok(())
}

/// Ids pra checar agora: `None` = todos os ativos; com ids, os pausados (e os que não existem) ficam de fora.
pub fn refresh_ids(c: &Connection, ids: Option<Vec<i64>>) -> Result<Vec<i64>> {
    let active = db::unpaused_ids(c)?;
    Ok(match ids {
        Some(ids) => ids.into_iter().filter(|id| active.contains(id)).collect(),
        None => active,
    })
}

const SOURCES: [&str; 5] = ["Google Flights", "Kiwi", "MSC", "Costa", "Google Hotels"];

/// Fontes que falharam numa checagem: as citadas no erro (inteiro ou parcial) e as linhas de cruzeiro
/// fora de `lines_ok`. Checagem interrompida pelo app fechando não é falha de fonte.
fn failed_sources(m: &Monitor, error: Option<&str>, lines_ok: Option<&[String]>) -> BTreeSet<&'static str> {
    let mut out = BTreeSet::new();
    if let Some(err) = error.filter(|e| !e.starts_with("Interrompida")) {
        for line in err.lines() {
            let found: Vec<_> = SOURCES.into_iter().filter(|s| line.contains(s)).collect();
            if found.is_empty() { out.insert("O buscador"); }
            out.extend(found);
        }
    }
    if let Some(ok) = lines_ok {
        for l in m.params["lines"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            if !ok.iter().any(|o| o == l) {
                out.insert(match l { "msc" => "MSC", "costa" => "Costa", _ => "O buscador" });
            }
        }
    }
    out
}

/// Spec: erro na mesma fonte nas 2 últimas checagens terminadas de um monitor vira aviso.
fn source_alerts(c: &Connection, monitors: &[Monitor]) -> Result<Vec<String>> {
    let mut st = c.prepare(
        "SELECT error,lines_ok FROM checks WHERE monitor_id=? AND status IS NOT NULL ORDER BY id DESC LIMIT 2")?;
    let mut alert = BTreeSet::new();
    for m in monitors {
        let last2: Vec<BTreeSet<&str>> = st.query_map([m.id], |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<String>>(1)?)))?
            .map(|row| row.map(|(e, l)| {
                let lines: Option<Vec<String>> = l.and_then(|s| serde_json::from_str(&s).ok());
                failed_sources(m, e.as_deref(), lines.as_deref())
            }))
            .collect::<rusqlite::Result<_>>()?;
        if let [a, b] = last2.as_slice() { alert.extend(a.intersection(b).copied()) }
    }
    Ok(alert.into_iter().map(|s| {
        let s = if s == "Costa" { "A Costa" } else { s };
        format!("{s} falhou nas 2 últimas checagens.")
    }).collect())
}

pub fn summary(c: &Connection) -> Result<Summary> {
    let recent = changes_24h(c)?;
    let monitors = db::list_monitors(c, None)?;
    let trips = db::list_trips(c)?;
    let n = |k| recent.iter().filter(|c| c.kind == k).count();
    let equal = monitors.iter().filter(|m| m.watching() && !recent.iter().any(|c| c.monitor_id == m.id)).count();
    let mut changes = vec![];
    for ch in recent.iter().rev() {
        let Some(m) = monitors.iter().find(|m| m.id == ch.monitor_id) else { continue };
        let trip = m.trip_id.and_then(|id| trips.iter().find(|t| t.id == id));
        let via = match m.kind {
            Kind::Flight => notify::flight_note(&db::check_offers(c, ch.check_id)?),
            Kind::Cruise | Kind::Hotel => None,
        };
        let plain = Monitor { limit_pp: None, ..m.clone() }; // sem o "faltam R$ X" da notificação
        let mut subtitle = notify::change_text(ch, &plain, trip, via.as_deref()).1;
        if m.kind != Kind::Flight && ch.option_key.is_some() {
            subtitle = [trip.map(|t| t.name.as_str()), Some(m.title.as_str())].into_iter().flatten()
                .collect::<Vec<_>>().join(" · ");
        }
        changes.push(ChangeRow { monitor_id: m.id, kind: ch.kind, title: notify::label(ch, m), subtitle,
                                 badge: change_badge(ch), new_pp: ch.new_pp, old_pp: ch.old_pp, at: ch.at.clone() });
    }
    // comprado e sem buscar: o erro antigo não interessa mais
    let searching: Vec<Monitor> = monitors.into_iter().filter(|m| m.bought.is_none() || m.watching()).collect();
    let source_alerts = source_alerts(c, &searching)?;
    Ok(Summary { down: n(ChangeKind::Down), up: n(ChangeKind::Up), equal, changes, source_alerts })
}

pub fn settings(c: &Connection) -> Result<Settings> {
    let get = |k, d| Ok::<_, anyhow::Error>(db::get_setting(c, k)?.and_then(|v| v.parse().ok()).unwrap_or(d));
    Ok(Settings { interval_hours: get("interval_hours", 2)?, summary_hour: get("summary_hour", 9)?,
                  last_round_at: db::get_setting(c, "last_round_at")?,
                  open_at_login: db::get_setting(c, "open_at_login")?.is_none_or(|v| v != "0"),
                  telegram_notify: db::get_setting(c, telegram::K_NOTIFY)?.is_none_or(|v| v != "0"),
                  home_airport: db::get_setting(c, K_HOME)?.filter(|v| !v.is_empty()) })
}

pub fn save_settings(c: &Connection, s: &Settings) -> Result<()> {
    if s.interval_hours < 1 || !(0..24).contains(&s.summary_hour) {
        return Err(anyhow!("Intervalo precisa ser de 1h ou mais e a hora do resumo entre 0 e 23."));
    }
    db::set_setting(c, "interval_hours", &s.interval_hours.to_string())?;
    db::set_setting(c, "summary_hour", &s.summary_hour.to_string())?;
    db::set_setting(c, "open_at_login", if s.open_at_login { "1" } else { "0" })?;
    match s.home_airport.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        Some(code) if crate::places::place(code).is_none() => return Err(anyhow!("Não conheço o aeroporto {code}.")),
        Some(code) => db::set_setting(c, K_HOME, code)?,
        None => { c.execute("DELETE FROM settings WHERE key=?", [K_HOME])?; }
    }
    db::set_setting(c, telegram::K_NOTIFY, if s.telegram_notify { "1" } else { "0" })
}

pub const K_HOME: &str = "home_airport";

// ---- comandos Tauri ----

type Res<T> = std::result::Result<T, String>;

fn with<T>(db: &Db, f: impl FnOnce(&Connection) -> Result<T>) -> Res<T> {
    let c = db.lock().map_err(|e| e.to_string())?;
    f(&c).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_sidebar(db: State<Db>) -> Res<Sidebar> { with(&db, sidebar) }

#[tauri::command]
pub fn get_trip(db: State<Db>, id: i64) -> Res<TripView> { with(&db, |c| trip_view(c, id)) }

#[tauri::command]
pub fn list_standalone(db: State<Db>) -> Res<Vec<MonitorRowData>> { with(&db, standalone) }

#[tauri::command]
pub fn get_monitor(db: State<Db>, id: i64) -> Res<MonitorDetail> { with(&db, |c| monitor_detail(c, id)) }

#[tauri::command]
pub fn create_trip(db: State<Db>, trip: Trip) -> Res<i64> { with(&db, |c| db::insert_trip(c, &trip)) }

fn capas_dir(app: &AppHandle) -> Res<PathBuf> {
    use tauri::Manager;
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("capas"))
}

#[tauri::command]
pub fn set_trip_cover(app: AppHandle, db: State<Db>, trip_id: i64, preset: String) -> Res<()> {
    let capas = capas_dir(&app)?;
    with(&db, |c| set_cover(c, &capas, trip_id, &preset))
}

/// async + spawn_blocking: a cópia (foto do iCloud pode baixar na hora) roda fora da thread principal e sem o banco;
/// o lock é só pra gravar.
#[tauri::command]
pub async fn set_trip_cover_photo(app: AppHandle, db: State<'_, Db>, trip_id: i64, path: String) -> Res<String> {
    let capas = capas_dir(&app)?;
    let dir = capas.clone();
    let dest = tauri::async_runtime::spawn_blocking(move || copy_photo(&dir, trip_id, Path::new(&path)))
        .await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())?;
    with(&db, |c| store_photo(c, &capas, trip_id, &dest))
}

#[tauri::command]
pub fn update_trip(app: AppHandle, db: State<Db>, trip: Trip) -> Res<()> {
    let capas = capas_dir(&app)?;
    with(&db, |c| save_trip(c, &capas, &trip))
}

// async: roda no runtime tokio, que o `enqueue` exige
#[tauri::command]
pub async fn create_monitor(db: State<'_, Db>, sched: State<'_, Scheduler>, monitor: Monitor) -> Res<i64> {
    let id = with(&db, |c| db::insert_monitor(c, &monitor))?;
    sched.enqueue(vec![id]);
    Ok(id)
}

#[tauri::command]
pub fn update_monitor(db: State<Db>, monitor: Monitor) -> Res<()> { with(&db, |c| db::update_monitor(c, &monitor)) }

#[tauri::command]
pub fn pause_monitor(db: State<Db>, id: i64, paused: bool) -> Res<()> {
    with(&db, |c| db::update_monitor(c, &Monitor { paused, ..monitor(c, id)? }))
}

#[tauri::command]
pub fn set_bought(db: State<Db>, id: i64, bought: Option<Bought>) -> Res<()> {
    if bought.as_ref().is_some_and(|b| b.paid_total <= 0) { return Err("O valor pago precisa ser maior que zero.".into()) }
    with(&db, |c| db::set_bought(c, id, bought.as_ref()))
}

#[tauri::command]
pub fn archive_monitor(db: State<Db>, id: i64) -> Res<()> { with(&db, |c| db::archive_monitor(c, id)) }

/// `None` = todos os monitores não pausados; com ids, também pula os pausados.
#[tauri::command]
pub async fn refresh(db: State<'_, Db>, sched: State<'_, Scheduler>, ids: Option<Vec<i64>>) -> Res<()> {
    let ids = with(&db, |c| refresh_ids(c, ids))?;
    sched.enqueue(ids);
    Ok(())
}

#[tauri::command]
pub fn get_summary(db: State<Db>) -> Res<Summary> { with(&db, summary) }

#[tauri::command]
pub fn get_settings(db: State<Db>) -> Res<Settings> { with(&db, settings) }

#[tauri::command]
pub fn set_settings(app: AppHandle, db: State<Db>, settings: Settings) -> Res<()> {
    with(&db, |c| save_settings(c, &settings))?;
    crate::sync_autostart(&app, settings.open_at_login);
    Ok(())
}

/// "Abrir app" e as linhas do painel da barra de menu; com id, a janela principal abre aquele monitor.
#[tauri::command]
pub fn show_main(app: AppHandle, monitor_id: Option<i64>) {
    crate::show_main_window(&app);
    if let Some(id) = monitor_id {
        let _ = app.emit("open-monitor", id);
    }
}

#[tauri::command]
pub fn get_telegram(db: State<Db>, bot: State<Arc<telegram::Bot>>) -> Res<telegram::Info> {
    let st = bot.status();
    with(&db, |c| telegram::info(c, &st))
}

/// Vazio desliga o bot; token novo reinicia o long polling.
#[tauri::command]
pub fn set_telegram_token(db: State<Db>, bot: State<Arc<telegram::Bot>>, token: String) -> Res<()> {
    with(&db, |c| telegram::save_token(c, &token))?;
    bot.set_token(token.trim());
    Ok(())
}

/// "trocar": o próximo /start vira o dono.
#[tauri::command]
pub fn clear_telegram_chat(db: State<Db>) -> Res<()> { with(&db, telegram::clear_chat) }

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::Path;

    fn tmp_dir(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("viagens-capas-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    const JPG: &[u8] = b"\xFF\xD8\xFF\xE0img";

    #[test]
    fn hospedagem_na_linha() {
        let c = db::test_db();
        let params = json!({"place":"Palermo, Buenos Aires","checkin":"2027-04-21","checkout":"2027-04-28","adults":2,"children_ages":[7]});
        let id = db::insert_monitor(&c, &Monitor { id: 0, trip_id: None, kind: Kind::Hotel, title: "Palermo, Buenos Aires".into(),
            params, limit_pp: None, paused: false, bought: None }).unwrap();
        let m = monitor(&c, id).unwrap();
        assert_eq!(row(&c, &m).unwrap().subtitle, "21 → 28/04 · 7 noites · 2 adultos e 1 criança");
        let k = db::start_check(&c, id).unwrap();
        let o = |name: &str, pp| OfferRow { option_key: Some(format!("hotel|{name}|2027-04-21|7")), price_pp: Some(pp), price_total: Some(pp * 7),
            summary: name.into(), details: json!({"name": name, "checkin":"2027-04-21","checkout":"2027-04-28","nights":7,"rating":4.3}),
            link: None, sold_out: false };
        db::finish_check(&c, k, CheckStatus::Ok, None, &[o("Caro", 600), o("Hotel Clásico Palermo", 412)], None).unwrap();
        let r = row(&c, &m).unwrap();
        assert_eq!((r.price_pp, r.price_total), (Some(412), Some(2884)));
        assert_eq!(r.subtitle, "21 → 28/04 · 7 noites · Hotel Clásico Palermo · nota 4,3 · 2 adultos e 1 criança");
        assert_eq!(sidebar(&c).unwrap().standalone[0].count, 2);
        assert_eq!(distance_text(&json!({"distance_km": 1.9})).unwrap(), "1,9 km");
        assert_eq!(distance_text(&json!({"distance_km": 0.41})).unwrap(), "410 m");
        assert_eq!(distance_text(&json!({"distance_km": null})), None);
        let e = failed_sources(&m, Some("O buscador falhou: Google Hotels: a lista de hotéis não apareceu"), None);
        assert_eq!(e.into_iter().collect::<Vec<_>>(), vec!["Google Hotels"]);
    }

    #[test]
    fn trip_cover_preset_and_photo() {
        let c = db::seeded_db();
        let trip = sidebar(&c).unwrap().trips[0].id;
        let cover = |c: &Connection| db::list_trips(c).unwrap().into_iter().find(|t| t.id == trip).unwrap().cover;
        let app = tmp_dir("photo");
        let capas = app.join("capas");
        set_cover(&c, &capas, trip, "neve").unwrap();
        assert_eq!(cover(&c).as_deref(), Some("neve"));
        assert!(set_cover(&c, &capas, trip, "lua").is_err());

        let src = app.join("praia.JPG");
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(&src, JPG).unwrap();
        let first = set_cover_photo(&c, &capas, trip, &src).unwrap();
        assert!(first.starts_with(capas.to_str().unwrap()) && first.ends_with(".jpg"));
        assert_eq!(std::fs::read(&first).unwrap(), JPG);
        assert_eq!(cover(&c), Some(format!("file:{first}")));
        // trocar de foto apaga a cópia anterior; voltar pra capa pronta também
        let second = set_cover_photo(&c, &capas, trip, &src).unwrap();
        assert_ne!(first, second);
        assert!(!Path::new(&first).exists() && Path::new(&second).exists());
        set_cover(&c, &capas, trip, "mar").unwrap();
        assert!(!Path::new(&second).exists());
        assert!(src.exists()); // o original nunca é apagado
        // editar a viagem não mexe na capa
        let mut t = db::list_trips(&c).unwrap().into_iter().find(|t| t.id == trip).unwrap();
        t.cover = None;
        t.name = "Outra".into();
        db::update_trip(&c, &t).unwrap();
        assert_eq!(cover(&c).as_deref(), Some("mar"));
        let _ = std::fs::remove_dir_all(&app);
    }

    #[test]
    fn photo_must_be_a_real_image_file() {
        let app = tmp_dir("reject");
        let capas = app.join("capas");
        std::fs::create_dir_all(&app).unwrap();
        let txt = app.join("x.txt");
        std::fs::write(&txt, JPG).unwrap();
        let fake = app.join("fake.png");
        std::fs::write(&fake, b"not an image").unwrap();
        let dir = app.join("pasta.jpg");
        std::fs::create_dir_all(&dir).unwrap();
        let real = app.join("real.jpg");
        std::fs::write(&real, JPG).unwrap();
        let link = app.join("link.jpg");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        for bad in [&txt, &fake, &dir, &link, &app.join("sumiu.jpg")] {
            assert!(copy_photo(&capas, 1, bad).is_err(), "{bad:?}");
        }
        for (name, head) in [("a.png", &b"\x89PNG\r\n\x1a\nxx"[..]), ("b.webp", b"RIFF\0\0\0\0WEBPxx"), ("c.heic", b"\0\0\0\x18ftypheic")] {
            let f = app.join(name);
            std::fs::write(&f, head).unwrap();
            assert!(copy_photo(&capas, 1, &f).is_ok(), "{name}");
        }
        let _ = std::fs::remove_dir_all(&app);
    }

    #[test]
    fn old_photo_deleted_only_inside_app_capas() {
        let c = db::seeded_db();
        let trip = sidebar(&c).unwrap().trips[0].id;
        let app = tmp_dir("outside");
        let user = app.join("Fotos/capas/ferias.jpg"); // outra pasta "capas", do usuário
        std::fs::create_dir_all(user.parent().unwrap()).unwrap();
        std::fs::write(&user, JPG).unwrap();
        c.execute("UPDATE trips SET cover=? WHERE id=?", rusqlite::params![format!("file:{}", user.display()), trip]).unwrap();
        set_cover(&c, &app.join("capas"), trip, "mar").unwrap();
        assert!(user.exists());
        let _ = std::fs::remove_dir_all(&app);
    }

    #[test]
    fn archiving_trip_removes_its_photo() {
        let c = db::seeded_db();
        let trip = sidebar(&c).unwrap().trips[0].id;
        let app = tmp_dir("archive");
        let capas = app.join("capas");
        std::fs::create_dir_all(&app).unwrap();
        let src = app.join("p.jpg");
        std::fs::write(&src, JPG).unwrap();
        let copy = set_cover_photo(&c, &capas, trip, &src).unwrap();
        let mut t = db::list_trips(&c).unwrap().into_iter().find(|t| t.id == trip).unwrap();
        t.archived_at = Some(db::now());
        save_trip(&c, &capas, &t).unwrap();
        assert!(!Path::new(&copy).exists() && src.exists());
        let _ = std::fs::remove_dir_all(&app);
    }

    #[test]
    fn explicit_refresh_skips_paused() {
        let c = db::seeded_db();
        let ms = db::list_monitors(&c, None).unwrap();
        db::update_monitor(&c, &Monitor { paused: true, ..ms[0].clone() }).unwrap();
        assert_eq!(refresh_ids(&c, Some(vec![ms[0].id, ms[1].id, 9999])).unwrap(), vec![ms[1].id]);
        assert!(!refresh_ids(&c, None).unwrap().contains(&ms[0].id));
    }

    #[test]
    fn detail_status_and_sidebar_paused() {
        let c = db::seeded_db();
        let cruise = sidebar(&c).unwrap().standalone[0].id;
        assert_eq!(monitor_detail(&c, cruise).unwrap().status, "ok");
        db::start_check(&c, cruise).unwrap();
        assert_eq!(monitor_detail(&c, cruise).unwrap().status, "loading");
        let m = monitor(&c, cruise).unwrap();
        db::update_monitor(&c, &Monitor { paused: true, ..m }).unwrap();
        assert!(sidebar(&c).unwrap().standalone[0].paused);
    }

    #[test]
    fn settings_expose_last_round_read_only() {
        let c = db::seeded_db();
        assert_eq!(settings(&c).unwrap().last_round_at, None);
        db::set_setting(&c, "last_round_at", "2026-12-14T15:30:00-03:00").unwrap();
        assert_eq!(settings(&c).unwrap().last_round_at.as_deref(), Some("2026-12-14T15:30:00-03:00"));
        let s: Settings = serde_json::from_value(json!({"interval_hours": 3, "summary_hour": 9})).unwrap();
        save_settings(&c, &s).unwrap();
        assert_eq!(settings(&c).unwrap().last_round_at.as_deref(), Some("2026-12-14T15:30:00-03:00"));
    }

    #[test]
    fn home_airport_saves_clears_and_rejects_unknown() {
        let c = db::test_db();
        assert_eq!(settings(&c).unwrap().home_airport, None);
        let s = |h: Option<&str>| Settings { home_airport: h.map(String::from), ..settings(&c).unwrap() };
        save_settings(&c, &s(Some("GRU"))).unwrap();
        assert_eq!(settings(&c).unwrap().home_airport.as_deref(), Some("GRU"));
        assert!(save_settings(&c, &s(Some("XXX"))).is_err());
        assert_eq!(settings(&c).unwrap().home_airport.as_deref(), Some("GRU"));
        save_settings(&c, &s(None)).unwrap();
        assert_eq!(settings(&c).unwrap().home_airport, None);
        // quem já tinha voos ganha a origem mais usada na migração 008
        let old = db::seeded_db();
        old.execute_batch(include_str!("../migrations/008_home_airport.sql")).unwrap();
        assert_eq!(db::get_setting(&old, K_HOME).unwrap().as_deref(), Some("FLN"));
    }

    #[test]
    fn open_at_login_defaults_on_and_off_sticks() {
        let c = db::seeded_db();
        assert!(settings(&c).unwrap().open_at_login);
        let s: Settings = serde_json::from_value(json!({"interval_hours": 2, "summary_hour": 9, "open_at_login": false})).unwrap();
        save_settings(&c, &s).unwrap();
        assert!(!settings(&c).unwrap().open_at_login);
    }

    #[test]
    fn seed_sidebar_and_trip_subtitle() {
        let c = db::seeded_db();
        let s = sidebar(&c).unwrap();
        let names: Vec<_> = s.trips.iter().map(|t| (t.name.as_str(), t.count)).collect();
        assert_eq!(names, [("Argentina", 2), ("Bolívia e Colômbia", 10)]);
        assert_eq!(s.standalone.len(), 1);
        assert_eq!(s.standalone[0].title, "Cruzeiros fevereiro");
        assert_eq!(s.standalone[0].kind, Kind::Cruise);

        let trip = s.trips[0].id;
        let v = trip_view(&c, trip).unwrap();
        assert_eq!(v.monitors.len(), 2);
        let m = v.monitors[0].id;
        assert_eq!(v.monitors[0].title, "FLN → AEP");
        assert_eq!(v.monitors[0].subtitle, "14 → 28/02 · 6 a 8 dias");
        assert_eq!(v.monitors[0].price_pp, None);

        let k = db::start_check(&c, m).unwrap();
        assert_eq!(trip_view(&c, trip).unwrap().monitors[0].status, "loading");
        let offer = OfferRow { option_key: Some("Gol|2027-05-06|2027-05-10|0".into()), price_pp: Some(740),
            price_total: Some(2960), summary: "Gol · direto".into(), link: None, sold_out: false,
            details: json!({"airline":"Gol","stops":0,"via":[],"depart":"2027-05-06","return":"2027-05-10",
                            "depart_time":"04:35","arrive_time":"06:00"}) };
        db::finish_check(&c, k, CheckStatus::Ok, None, &[offer], None).unwrap();
        let row = &trip_view(&c, trip).unwrap().monitors[0];
        assert_eq!(row.subtitle, "06 → 10/05 · Gol · direto · sai 04h35");
        assert_eq!((row.price_pp, row.status), (Some(740), "ok"));
    }

    #[test]
    fn badge_summary_and_errors() {
        let c = db::seeded_db();
        let trip = sidebar(&c).unwrap().trips[0].id;
        let m = trip_view(&c, trip).unwrap().monitors[0].id;
        let offer = |pp| OfferRow { option_key: Some("k".into()), price_pp: Some(pp), price_total: Some(pp * 4),
            summary: String::new(), link: None, sold_out: false,
            details: json!({"airline":"Gol","stops":0,"depart":"2027-02-14","return":"2027-02-21"}) };
        let k = db::start_check(&c, m).unwrap();
        db::finish_check(&c, k, CheckStatus::Ok, Some("Kiwi 2027-02: timeout"), &[offer(740)], None).unwrap();
        db::insert_changes(&c, &[Change { id: None, monitor_id: m, check_id: k, option_key: None, kind: ChangeKind::Down,
            old_pp: Some(800), new_pp: Some(740), at: db::now(), notified_at: None }]).unwrap();
        let b = trip_view(&c, trip).unwrap().monitors[0].badge.clone().unwrap();
        assert_eq!((b.kind, b.text.as_str()), ("down", "caiu R$ 60"));

        let s = summary(&c).unwrap();
        assert_eq!((s.down, s.up, s.equal), (1, 0, 12));
        assert_eq!(s.changes[0].title, "FLN → AEP");
        assert_eq!(s.changes[0].subtitle, "Argentina · 14 → 28/02 · Gol direto");
        assert!(s.source_alerts.is_empty()); // uma falha só não alerta
        assert_eq!(sidebar(&c).unwrap().summary_count, 1);
        assert_eq!(sidebar(&c).unwrap().trips[0].trend, "down");

        let k2 = db::start_check(&c, m).unwrap();
        db::finish_check(&c, k2, CheckStatus::Error, Some("O buscador falhou: x"), &[], None).unwrap();
        let r = &trip_view(&c, trip).unwrap().monitors[0];
        assert_eq!((r.status, r.error.as_deref(), r.price_pp), ("error", Some("O buscador falhou: x"), Some(740)));
        assert_eq!(monitor_detail(&c, m).unwrap().checks_count, 2);
    }

    #[test]
    fn source_alert_needs_two_failures_in_a_row() {
        let c = db::seeded_db();
        let ms = db::list_monitors(&c, None).unwrap();
        let (f, cruise) = (ms[0].id, ms.iter().find(|m| m.kind == Kind::Cruise).unwrap().id);
        let run = |m, st, err: Option<&str>, lines: Option<&[String]>| {
            let k = db::start_check(&c, m).unwrap();
            db::finish_check(&c, k, st, err, &[], lines).unwrap();
        };
        let alerts = || summary(&c).unwrap().source_alerts;
        run(f, CheckStatus::Ok, Some("Kiwi 2027-02: timeout"), None);
        assert!(alerts().is_empty());
        run(f, CheckStatus::Error, Some("O buscador falhou: Kiwi 2027-03: timeout"), None);
        assert_eq!(alerts(), ["Kiwi falhou nas 2 últimas checagens."]);
        run(f, CheckStatus::Ok, None, None);
        run(f, CheckStatus::Ok, Some("Kiwi x: y"), None);
        assert!(alerts().is_empty()); // falha, ok, falha
        // checagem interrompida pelo app não conta como falha da fonte
        run(f, CheckStatus::Error, Some("Interrompida (o app fechou durante a busca)"), None);
        assert!(alerts().is_empty());
        // linha de cruzeiro ausente de lines_ok duas vezes
        let msc = ["msc".to_string()];
        run(cruise, CheckStatus::Ok, None, Some(&msc));
        run(cruise, CheckStatus::Empty, None, Some(&msc));
        assert_eq!(alerts(), ["A Costa falhou nas 2 últimas checagens."]);
    }

    fn offer(key: &str, pp: i64, total: i64) -> OfferRow {
        OfferRow { option_key: Some(key.into()), price_pp: Some(pp), price_total: Some(total), summary: "s".into(), details: json!({}), link: None, sold_out: false }
    }
    fn add(c: &Connection, trip: i64, kind: Kind, title: &str, offers: &[OfferRow]) -> i64 {
        let id = db::insert_monitor(c, &Monitor { id: 0, trip_id: Some(trip), kind, title: title.into(), params: json!({"adults":1}), limit_pp: None, paused: false, bought: None }).unwrap();
        if !offers.is_empty() {
            let k = db::start_check(c, id).unwrap();
            db::finish_check(c, k, CheckStatus::Ok, None, offers, None).unwrap();
        }
        id
    }
    fn trip(c: &Connection, limit_total: Option<i64>) -> i64 {
        db::insert_trip(c, &Trip { id: 0, name: "IEM Rio".into(), starts_on: None, ends_on: None, note: None, created_at: String::new(), archived_at: None, cover: None, limit_total }).unwrap()
    }

    #[test]
    fn trip_total_takes_cheapest_per_kind_plus_bought() {
        let c = db::test_db();
        let t = trip(&c, None);
        assert!(trip_total(&c, t).unwrap().is_none());
        let a = add(&c, t, Kind::Flight, "cara", &[offer("a", 700, 1400)]);
        let b = add(&c, t, Kind::Flight, "barata", &[offer("a", 660, 660)]);
        assert!(trip_total(&c, t).unwrap().is_none()); // um tipo só: seria repetir o preço da linha
        let h = add(&c, t, Kind::Hotel, "Barra", &[]);
        let r = trip_total(&c, t).unwrap().unwrap();
        assert_eq!((r.total, r.missing), (660, vec![Kind::Hotel]));
        let k = db::start_check(&c, h).unwrap();
        db::finish_check(&c, k, CheckStatus::Ok, None, &[offer("hotel|A|2027-05-07|3", 180, 540)], None).unwrap();
        let r = trip_total(&c, t).unwrap().unwrap();
        assert_eq!((r.total, r.parts.len(), r.missing.len()), (1200, 2, 0));

        // comprou a cara: vale o que pagou, e a outra passagem deixa de contar
        db::set_bought(&c, a, Some(&Bought { at: String::new(), paid_total: 1000, option_key: None })).unwrap();
        let r = trip_total(&c, t).unwrap().unwrap();
        assert_eq!((r.total, r.parts[0].title.as_str(), r.parts[0].bought), (1540, "cara", true));
        assert_eq!(db::unpaused_ids(&c).unwrap(), [b, h]);
        db::set_bought(&c, h, Some(&Bought { at: String::new(), paid_total: 600, option_key: Some("hotel|A|2027-05-07|3".into()) })).unwrap();
        assert_eq!(db::unpaused_ids(&c).unwrap(), [b, h]); // reserva vigiada segue buscando
        let m = monitor(&c, h).unwrap();
        let r = row(&c, &m).unwrap();
        assert_eq!((r.badge.unwrap().text.as_str(), r.subtitle.starts_with("A · ")), ("R$ 60 mais barato", true));
        db::update_monitor(&c, &Monitor { title: "Outro".into(), bought: None, ..m }).unwrap();
        assert!(monitor(&c, h).unwrap().bought.is_some()); // editar o monitor não desfaz a compra
        db::set_bought(&c, h, None).unwrap();
        assert!(monitor(&c, h).unwrap().bought.is_none());
    }

    #[test]
    fn trip_total_alerts_once_and_again_only_if_lower() {
        let c = db::test_db();
        let t = trip(&c, Some(1200));
        let f = add(&c, t, Kind::Flight, "voo", &[offer("a", 660, 660)]);
        let h = add(&c, t, Kind::Hotel, "Barra", &[]);
        let db = Mutex::new(c);
        let sent = || {
            let out = std::cell::RefCell::new(vec![]);
            notify::flush_totals_with(&db, |x| { out.borrow_mut().push(x); true }, |_, _| {});
            out.into_inner()
        };
        let price = |id, total| {
            let c = db.lock().unwrap();
            let k = db::start_check(&c, id).unwrap();
            db::finish_check(&c, k, CheckStatus::Ok, None, &[offer("a", total, total)], None).unwrap();
        };
        assert!(sent().is_empty()); // sem preço da hospedagem o total está incompleto
        price(h, 540);
        assert_eq!(sent(), [("IEM Rio por R$ 1.200 no total".to_string(), "Passagem R$ 660 + Hospedagem R$ 540. Passou do seu limite de R$ 1.200.".to_string())]);
        assert!(sent().is_empty());
        price(f, 600);
        assert_eq!(sent().len(), 1);
        price(f, 900);
        assert!(sent().is_empty());
        price(f, 650); // voltou a ficar abaixo depois de subir: avisa de novo
        assert_eq!(sent().len(), 1);
    }

    #[test]
    fn cheaper_booking_is_never_buried_in_the_batch() {
        let c = db::test_db();
        let t = trip(&c, None);
        let key = "hotel|A|2027-05-07|3";
        let (f, g, h) = (add(&c, t, Kind::Flight, "v1", &[]), add(&c, t, Kind::Flight, "v2", &[]), add(&c, t, Kind::Hotel, "Barra", &[]));
        db::set_bought(&c, h, Some(&Bought { at: String::new(), paid_total: 918, option_key: Some(key.into()) })).unwrap();
        let ch = |id, k: Option<&str>, new| {
            let check = db::start_check(&c, id).unwrap();
            Change { id: None, monitor_id: id, check_id: check, option_key: k.map(String::from), kind: ChangeKind::Down,
                     old_pp: Some(700), new_pp: Some(new), at: "2099-01-01T10:00:00".into(), notified_at: None }
        };
        db::insert_changes(&c, &[ch(f, None, 595), ch(h, Some(key), 256), ch(g, None, 650)]).unwrap();
        let db = Mutex::new(c);
        let mut out = vec![];
        notify::flush_with(&db, |x| { out.push(x.0); true }, |_, _| Ok(()));
        assert_eq!(out, ["A está R$ 150 mais barato que a sua reserva", "2 preços mexeram"]);
        assert!(db::unnotified_changes(&db.lock().unwrap()).unwrap().is_empty());
    }
}
