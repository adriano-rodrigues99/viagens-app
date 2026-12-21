//! Textos (pt-BR, tela 7) e envio das notificações do Mac.
use crate::{db, telegram};
use crate::fmt::{brl, data_curta, intervalo, noites};
use crate::model::{Change, ChangeKind, Kind, Monitor, OfferRow, Trip};
use std::collections::HashSet;
use std::sync::Mutex;
use tauri_plugin_notification::NotificationExt;

/// Cruzeiro com opção (`line|ship|cabin|embark`): "Costa Diadema 27/02"; senão o título do monitor.
/// Hospedagem com opção (`hotel|nome|entrada|noites`): o nome do hotel.
pub(crate) fn label(c: &Change, m: &Monitor) -> String {
    let Some(key) = &c.option_key else { return m.title.clone() };
    match m.kind {
        Kind::Flight => m.title.clone(),
        Kind::Cruise => cruise_name(key).unwrap_or_else(|| m.title.clone()),
        Kind::Hotel => crate::diff::hotel_name(key).to_string(),
    }
}

/// " por noite" depois do preço da hospedagem; passagem e cruzeiro ficam sem.
fn unit(m: &Monitor) -> &'static str {
    if m.kind == Kind::Hotel { " por noite" } else { "" }
}

/// `line|ship|cabin|embark` -> "Costa Diadema 27/02" (sem data se o embarque vier vazio).
fn cruise_name(key: &str) -> Option<String> {
    let mut p = key.split('|');
    let ship = p.nth(1).filter(|s| !s.is_empty())?;
    Some(match p.nth(1) {
        Some(e) if e.len() >= 10 => format!("{ship} {}", data_curta(e)),
        _ => ship.to_string(),
    })
}

/// "Gol direto" / "Azul 1 parada" / "Azul 3 paradas" da oferta mais barata com preço.
pub fn flight_note(offers: &[OfferRow]) -> Option<String> {
    let o = offers.iter().filter(|o| o.price_pp.is_some()).min_by_key(|o| o.price_pp)?;
    let airline = o.details["airline"].as_str()?;
    Some(match o.details["stops"].as_i64().unwrap_or(0) {
        0 => format!("{airline} direto"),
        1 => format!("{airline} 1 parada"),
        n => format!("{airline} {n} paradas"),
    })
}

/// "FLN → GIG caiu R$ 40" (sem o preço novo).
fn headline(c: &Change, m: &Monitor) -> String {
    let l = label(c, m);
    let delta = || brl((c.old_pp.unwrap_or(0) - c.new_pp.unwrap_or(0)).abs());
    match c.kind {
        ChangeKind::Down => format!("{l} caiu {}", delta()),
        ChangeKind::Up => format!("{l} subiu {}", delta()),
        ChangeKind::SoldOut => format!("{l} esgotou"),
        ChangeKind::Back => format!("{l} voltou"),
        ChangeKind::First => format!("{l}: opção nova"),
    }
}

pub(crate) fn dates(m: &Monitor) -> Option<String> {
    let s = |v: Option<&serde_json::Value>| v.and_then(|v| v.as_str()).map(str::to_owned);
    let p = &m.params;
    if m.kind == Kind::Hotel {
        return hotel_dates(p);
    }
    let (a, b) = match (s(p.get("depart")), s(p.get("return"))) {
        (Some(a), Some(b)) => (a, b),
        _ => (s(p.pointer("/window/from"))?, s(p.pointer("/window/to"))?),
    };
    Some(intervalo(&a, &b))
}

/// "21 → 28/04 · 7 noites" (datas fixas) ou "01 → 30/04 · 7 noites" (período).
pub(crate) fn hotel_dates(p: &serde_json::Value) -> Option<String> {
    let s = |k: &str| p.pointer(k).and_then(|v| v.as_str()).map(str::to_owned);
    if let (Some(a), Some(b)) = (s("/checkin"), s("/checkout")) {
        let n = chrono::NaiveDate::parse_from_str(&b, "%Y-%m-%d").ok()? - chrono::NaiveDate::parse_from_str(&a, "%Y-%m-%d").ok()?;
        return Some(format!("{} · {}", intervalo(&a, &b), noites(n.num_days())));
    }
    let n = p.pointer("/period/nights")?.as_i64()?;
    Some(format!("{} · {}", intervalo(&s("/period/from")?, &s("/period/to")?), noites(n)))
}

/// Reserva já feita que ficou mais barata: a mudança é desde a compra e da opção vigiada.
fn rebook_text(c: &Change, m: &Monitor, trip: Option<&Trip>) -> Option<(String, String)> {
    let b = m.bought.as_ref().filter(|b| b.option_key.is_some() && b.option_key == c.option_key && c.at >= b.at)?;
    let nights: i64 = c.option_key.as_deref()?.rsplit('|').next()?.parse().ok()?;
    let total = c.new_pp? * nights;
    let place = trip.map_or(m.title.as_str(), |t| t.name.as_str());
    Some((format!("{} está {} mais barato que a sua reserva", label(c, m), brl(b.paid_total - total)),
          format!("{place}. Você pagou {}, agora sai {}. Se der pra cancelar grátis, reserve de novo.", brl(b.paid_total), brl(total))))
}

pub fn change_text(c: &Change, m: &Monitor, trip: Option<&Trip>, via: Option<&str>,
) -> (String, String) {
    if let Some(t) = rebook_text(c, m, trip) { return t }
    let mut title = headline(c, m);
    if let (Some(p), true) = (c.new_pp, c.kind != ChangeKind::SoldOut) {
        title = format!("{title}{} {}{}", if c.kind == ChangeKind::First { "," } else { ":" }, brl(p), unit(m));
    }
    let mut parts: Vec<String> = Vec::new();
    if let Some(t) = trip {
        parts.push(t.name.clone());
    }
    if m.kind == Kind::Hotel && c.option_key.is_some() {
        parts.push(m.title.clone()); // o lugar; o hotel já está no título
    }
    if let Some(d) = dates(m) {
        parts.push(d);
    }
    if let Some(v) = via {
        parts.push(v.to_string());
    }
    let mut body = parts.join(" · ");
    if let (Some(lim), Some(p), true) = (m.limit_pp, c.new_pp, c.kind != ChangeKind::SoldOut) {
        let s = if p <= lim {
            format!("Passou do seu limite de {}{}.", brl(lim), unit(m))
        } else {
            format!("Faltam {}{} pro seu limite.", brl(p - lim), unit(m))
        };
        body = if body.is_empty() { s } else { format!("{body}. {s}") };
    }
    (title, body)
}

pub fn batch_text(changes: &[(Change, Monitor)]) -> Option<(String, String)> {
    match changes {
        [] => None,
        [(c, m)] => Some(change_text(c, m, None, None)),
        [(c, m), rest @ ..] => Some((
            format!("{} preços mexeram", changes.len()),
            format!("{} e mais {}", headline(c, m), rest.len()),
        )),
    }
}

pub fn summary_text(changes_24h: &[Change], equal: usize) -> Option<(String, String)> {
    let ch: Vec<&Change> = changes_24h.iter().filter(|c| c.kind != ChangeKind::First).collect();
    if ch.is_empty() {
        return None;
    }
    let n = |k| ch.iter().filter(|c| c.kind == k).count();
    let (down, up) = (n(ChangeKind::Down), n(ChangeKind::Up));
    let mut parts = Vec::new();
    if down > 0 {
        parts.push(format!("{down} {}", if down == 1 { "caiu" } else { "caíram" }));
    }
    if up > 0 {
        parts.push(format!("{up} {}", if up == 1 { "subiu" } else { "subiram" }));
    }
    if equal > 0 {
        parts.push(format!("{equal} {}", if equal == 1 { "igual" } else { "iguais" }));
    }
    let title = if parts.is_empty() {
        "Ontem: houve mudanças".to_string()
    } else {
        format!("Ontem: {}", parts.join(", "))
    };
    let drop = |c: &Change| c.old_pp.unwrap_or(0) - c.new_pp.unwrap_or(0);
    let best = ch.iter().filter(|c| c.kind == ChangeKind::Down).max_by_key(|c| drop(c));
    let body = match best {
        Some(c) => {
            let name = c.option_key.as_deref().and_then(cruise_name).map(|n| format!("{n}, "));
            let unit = if c.option_key.as_deref().is_some_and(|k| k.starts_with("hotel|")) { " por noite" } else { "" };
            format!("Maior queda: {}{}{unit}. Toque pra ver o resumo.", name.unwrap_or_default(), brl(drop(c)))
        }
        None => "Toque pra ver o resumo.".to_string(),
    };
    Some((title, body))
}

fn show(app: &tauri::AppHandle, (title, body): (String, String)) -> bool {
    match app.notification().builder().title(title).body(body).show() {
        Ok(()) => true,
        Err(e) => {
            eprintln!("notificação falhou: {e}");
            false
        }
    }
}

/// Envia as mudanças ainda não notificadas (1 = detalhe, várias = uma só) e as marca.
pub fn flush(app: &tauri::AppHandle, db: &Mutex<rusqlite::Connection>) {
    flush_with(db, |t| show(app, t), |t, m| {
        telegram::spawn_send(t, m);
        Ok(())
    });
}

/// Avisa (Mac e Telegram) quando o total de uma viagem chega ao limite dela, e de novo só se cair mais.
pub fn flush_totals(app: &tauri::AppHandle, db: &Mutex<rusqlite::Connection>) {
    flush_totals_with(db, |t| show(app, t), telegram::spawn_send);
}

pub(crate) fn flush_totals_with(
    db: &Mutex<rusqlite::Connection>,
    show: impl Fn((String, String)) -> bool,
    tg: impl Fn(telegram::Target, telegram::Msg),
) {
    let load = || -> anyhow::Result<(Vec<(i64, i64, (String, String))>, Option<telegram::Target>)> {
        let c = db.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let mut out = vec![];
        for t in db::list_trips(&c)? {
            let Some(limit) = t.limit_total else { continue };
            let Some(sum) = crate::commands::trip_total(&c, t.id)? else { continue };
            // falta preço de algum tipo: o total está incompleto, não dá pra comparar
            if !sum.missing.is_empty() || sum.parts.iter().all(|p| p.bought) { continue }
            if sum.total > limit { db::set_total_alerted(&c, t.id, None)?; continue }
            if db::total_alerted(&c, t.id)?.is_some_and(|last| sum.total >= last) { continue }
            let parts = sum.parts.iter().map(|p| format!("{} {}", p.kind.noun(), brl(p.price))).collect::<Vec<_>>().join(" + ");
            out.push((t.id, sum.total, (format!("{} por {} no total", t.name, brl(sum.total)),
                                        format!("{parts}. Passou do seu limite de {}.", brl(limit)))));
        }
        Ok((out, telegram::target(&c)?))
    };
    let (alerts, target) = match load() { Ok(x) => x, Err(e) => return eprintln!("total da viagem: {e}") };
    for (id, total, text) in alerts {
        if !show(text.clone()) { continue }
        if let Some(Err(e)) = db.lock().ok().map(|c| db::set_total_alerted(&c, id, Some(total))) { eprintln!("total da viagem: {e}") }
        if let Some(t) = &target { tg(t.clone(), telegram::alert(&text.0, &text.1, None)) }
    }
}

/// `flush` sem o Tauri: `show` é a notificação do Mac (decide o notified_at); `tg` recebe o mesmo texto
/// depois, e sua falha só vai pro log.
pub(crate) fn flush_with(
    db: &Mutex<rusqlite::Connection>,
    mut show: impl FnMut((String, String)) -> bool,
    mut tg: impl FnMut(telegram::Target, telegram::Msg) -> anyhow::Result<()>,
) {
    type Alert = (Vec<i64>, Option<(String, String)>, Option<String>); // mudanças, texto, link
    let load = || -> anyhow::Result<(Vec<Alert>, Option<telegram::Target>)> {
        let c = db.lock().map_err(|e| anyhow::anyhow!("{e}"))?;
        let (monitors, trips) = (db::list_monitors(&c, None)?, db::list_trips(&c)?);
        let (pairs, orphans): (Vec<_>, Vec<_>) = db::unnotified_changes(&c)?.into_iter()
            .map(|ch| (monitors.iter().find(|m| m.id == ch.monitor_id).cloned(), ch)).partition(|(m, _)| m.is_some());
        let pairs = pairs.into_iter().filter_map(|(m, ch)| Some((ch, m?)));
        // Reserva que barateou pede ação: sai sozinha, nunca dentro de "N preços mexeram".
        let (rebook, rest): (Vec<_>, Vec<_>) = pairs.partition(|(ch, m)| rebook_text(ch, m, None).is_some());
        // Mudança de monitor arquivado não tem o que mostrar: marca mesmo assim, senão trava a fila.
        let mut out: Vec<Alert> = vec![(orphans.iter().filter_map(|(_, ch)| ch.id).collect(), None, None)];
        for group in rebook.into_iter().map(|p| vec![p]).chain([rest]) {
            let ids = group.iter().filter_map(|(ch, _)| ch.id).collect();
            let [(ch, m)] = group.as_slice() else { out.push((ids, batch_text(&group), None)); continue };
            // ofertas da checagem, só pra mudança única: nota do voo mais barato e link "Abrir"
            let offers = db::check_offers(&c, ch.check_id).unwrap_or_default();
            let trip = m.trip_id.and_then(|id| trips.iter().find(|t| t.id == id));
            let note = flight_note(&offers);
            let via = note.as_deref().filter(|_| m.kind == Kind::Flight);
            let same = offers.iter().find(|o| o.option_key.is_some() && o.option_key == ch.option_key);
            let best = offers.iter().filter(|o| o.price_pp.is_some()).min_by_key(|o| o.price_pp);
            out.push((ids, Some(change_text(ch, m, trip, via)), same.or(best).and_then(|o| o.link.clone())));
        }
        Ok((out, telegram::target(&c).ok().flatten()))
    };
    let (alerts, target) = match load() { Ok(x) => x, Err(e) => return eprintln!("flush: falha lendo o banco: {e}") };
    for (ids, text, link) in alerts {
        if ids.is_empty() || text.as_ref().is_some_and(|t| !show(t.clone())) { continue }
        if let Some(Err(e)) = db.lock().ok().map(|c| db::mark_notified(&c, &ids)) { eprintln!("mark_notified: {e}") }
        if let (Some(t), Some((title, body))) = (&target, text) {
            if let Err(e) = tg(t.clone(), telegram::alert(&title, &body, link.as_deref())) { eprintln!("telegram: {e}") }
        }
    }
}

/// Resumo das últimas 24h; `equal` = monitores ativos sem mudança. `None` = nada mudou.
pub(crate) fn summary_for(c: &rusqlite::Connection) -> anyhow::Result<Option<(String, String)>> {
    let since = (chrono::Local::now() - chrono::Duration::hours(24))
        .format("%Y-%m-%dT%H:%M:%S")
        .to_string();
    let changes = db::changes_since(c, &since)?;
    let changed: HashSet<i64> =
        changes.iter().filter(|c| c.kind != ChangeKind::First).map(|c| c.monitor_id).collect();
    let equal = db::list_monitors(c, None)?.iter().filter(|m| m.watching() && !changed.contains(&m.id)).count();
    Ok(summary_text(&changes, equal))
}

/// Resumo das 9h, no Mac e no Telegram.
pub fn send_summary(app: &tauri::AppHandle, db: &Mutex<rusqlite::Connection>) {
    let loaded = {
        let Ok(c) = db.lock() else { return };
        (summary_for(&c), telegram::target(&c).ok().flatten())
    };
    let (text, target) = match loaded {
        (Ok(Some(t)), target) => (t, target),
        (Ok(None), _) => return,
        (Err(e), _) => return eprintln!("send_summary: {e}"),
    };
    show(app, text.clone());
    if let Some(t) = target {
        telegram::spawn_send(t, telegram::alert(&text.0, &text.1, None));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mon(limit: Option<i64>) -> Monitor {
        Monitor {
            id: 1, trip_id: Some(1), kind: Kind::Flight, title: "FLN → GIG".into(),
            params: json!({"origin":"FLN","destination":"GIG","depart":"2027-05-06","return":"2027-05-10"}),
            limit_pp: limit, paused: false, bought: None
        }
    }
    fn trip() -> Trip {
        Trip { id: 1, name: "ESL Rio 2027".into(), starts_on: None, ends_on: None, note: None,
            created_at: String::new(), archived_at: None, cover: None, limit_total: None }
    }
    fn ch(kind: ChangeKind, old: Option<i64>, new: Option<i64>, key: Option<&str>) -> Change {
        Change { id: Some(1), monitor_id: 1, check_id: 1, option_key: key.map(Into::into), kind,
            old_pp: old, new_pp: new, at: String::new(), notified_at: None }
    }

    #[test]
    fn queda_com_limite() {
        let (t, b) = change_text(&ch(ChangeKind::Down, Some(780), Some(740), None), &mon(Some(680)), Some(&trip()), None);
        assert_eq!(t, "FLN → GIG caiu R$ 40: R$ 740");
        assert!(b.starts_with("ESL Rio 2027 · 06 → 10/05"));
        assert!(b.ends_with("Faltam R$ 60 pro seu limite."));
    }

    #[test]
    fn corpo_completo_da_tela_7() {
        let c = ch(ChangeKind::Down, Some(780), Some(740), None);
        let (_, b) = change_text(&c, &mon(Some(680)), Some(&trip()), Some("Gol direto"));
        assert_eq!(b, "ESL Rio 2027 · 06 → 10/05 · Gol direto. Faltam R$ 60 pro seu limite.");
    }

    #[test]
    fn nota_do_voo_mais_barato() {
        let o = |pp: Option<i64>, airline: &str, stops: i64| OfferRow {
            option_key: None, price_pp: pp, price_total: pp, summary: String::new(),
            details: json!({"airline": airline, "stops": stops}), link: None, sold_out: false,
        };
        let offers = [o(Some(900), "Latam", 1), o(None, "X", 0), o(Some(740), "Gol", 0)];
        assert_eq!(flight_note(&offers).as_deref(), Some("Gol direto"));
        assert_eq!(flight_note(&[o(Some(500), "Azul", 1)]).as_deref(), Some("Azul 1 parada"));
        assert_eq!(flight_note(&[o(Some(500), "Azul", 3)]).as_deref(), Some("Azul 3 paradas"));
        assert_eq!(flight_note(&[]), None);
    }

    #[test]
    fn abaixo_do_limite() {
        let (_, b) = change_text(&ch(ChangeKind::Down, Some(780), Some(640), None), &mon(Some(680)), Some(&trip()), None);
        assert!(b.ends_with("Passou do seu limite de R$ 680."));
    }

    #[test]
    fn subiu_esgotou_voltou_nova() {
        let m = mon(None);
        assert_eq!(change_text(&ch(ChangeKind::Up, Some(700), Some(740), None), &m, None, None).0, "FLN → GIG subiu R$ 40: R$ 740");
        assert_eq!(change_text(&ch(ChangeKind::SoldOut, Some(700), None, None), &m, None, None).0, "FLN → GIG esgotou");
        assert_eq!(change_text(&ch(ChangeKind::Back, None, Some(700), None), &m, None, None).0, "FLN → GIG voltou: R$ 700");
        let mut cm = mon(None);
        cm.kind = Kind::Cruise;
        cm.title = "MSC".into();
        let key = "costa|Costa Diadema|balcony|2027-02-27";
        assert_eq!(change_text(&ch(ChangeKind::First, None, Some(2000), Some(key)), &cm, None, None).0, "Costa Diadema 27/02: opção nova, R$ 2.000");
    }

    fn hotel_mon() -> Monitor {
        Monitor { id: 1, trip_id: Some(1), kind: Kind::Hotel, title: "Palermo, Buenos Aires".into(),
            params: json!({"place":"Palermo, Buenos Aires","checkin":"2027-04-21","checkout":"2027-04-28","adults":2}),
            limit_pp: Some(450), paused: false, bought: None }
    }

    #[test]
    fn hospedagem_por_noite() {
        let key = Some("hotel|Hotel Clásico Palermo|2027-04-21|7");
        let (t, b) = change_text(&ch(ChangeKind::Down, Some(430), Some(412), key), &hotel_mon(), Some(&trip()), None);
        assert_eq!(t, "Hotel Clásico Palermo caiu R$ 18: R$ 412 por noite");
        assert_eq!(b, "ESL Rio 2027 · Palermo, Buenos Aires · 21 → 28/04 · 7 noites. Passou do seu limite de R$ 450 por noite.");
        let (t, b) = change_text(&ch(ChangeKind::First, None, Some(470), key), &hotel_mon(), None, None);
        assert_eq!(t, "Hotel Clásico Palermo: opção nova, R$ 470 por noite");
        assert!(b.ends_with("Faltam R$ 20 por noite pro seu limite."), "{b}");
        let mut per = hotel_mon();
        per.params = json!({"period":{"from":"2027-04-01","to":"2027-04-30","nights":7}});
        assert_eq!(dates(&per).as_deref(), Some("01 → 30/04 · 7 noites"));
    }

    #[test]
    fn lote() {
        assert!(batch_text(&[]).is_none());
        let one = [(ch(ChangeKind::Down, Some(780), Some(740), None), mon(None))];
        assert_eq!(batch_text(&one).unwrap().0, "FLN → GIG caiu R$ 40: R$ 740");
        let three = [one[0].clone(), one[0].clone(), one[0].clone()];
        assert_eq!(batch_text(&three).unwrap(), ("3 preços mexeram".into(), "FLN → GIG caiu R$ 40 e mais 2".into()));
    }

    #[test]
    fn resumo() {
        assert!(summary_text(&[], 5).is_none());
        let key = "costa|Costa Diadema|balcony|2027-02-27";
        let cs = [
            ch(ChangeKind::Down, Some(900), Some(821), Some(key)),
            ch(ChangeKind::Down, Some(780), Some(740), None),
            ch(ChangeKind::Up, Some(700), Some(710), None),
        ];
        assert_eq!(summary_text(&cs, 19).unwrap(), (
            "Ontem: 2 caíram, 1 subiu, 19 iguais".into(),
            "Maior queda: Costa Diadema 27/02, R$ 79. Toque pra ver o resumo.".into(),
        ));
        let h = [ch(ChangeKind::Down, Some(430), Some(412), Some("hotel|Hotel Clásico Palermo|2027-04-21|7"))];
        assert_eq!(summary_text(&h, 0).unwrap().1, "Maior queda: Hotel Clásico Palermo, R$ 18 por noite. Toque pra ver o resumo.");
    }

    /// Banco com o Telegram ligado e uma queda de preço não notificada, com link na oferta.
    fn pending() -> (Mutex<rusqlite::Connection>, i64) {
        let c = db::seeded_db();
        telegram::save_token(&c, "123:fake").unwrap();
        telegram::handle_update(&c, 7, "Eu", &format!("/start {}", telegram::link_code(&c).unwrap())).unwrap();
        let m = db::list_monitors(&c, None).unwrap()[0].id;
        let k = db::start_check(&c, m).unwrap();
        let o = OfferRow { option_key: Some("k".into()), price_pp: Some(740), price_total: None, summary: String::new(),
            details: json!({"airline": "Gol", "stops": 0}), link: Some("https://x.test/oferta".into()), sold_out: false };
        db::finish_check(&c, k, crate::model::CheckStatus::Ok, None, &[o], None).unwrap();
        db::insert_changes(&c, &[Change { id: None, monitor_id: m, check_id: k, option_key: None, kind: ChangeKind::Down,
            old_pp: Some(800), new_pp: Some(740), at: db::now(), notified_at: None }]).unwrap();
        (Mutex::new(c), m)
    }
    fn unnotified(db: &Mutex<rusqlite::Connection>) -> usize { db::unnotified_changes(&db.lock().unwrap()).unwrap().len() }

    #[test]
    fn telegram_recebe_o_mesmo_texto_com_abrir() {
        let (db, _) = pending();
        let (mut mac, mut tg) = (None, None);
        flush_with(&db, |t| { mac = Some(t); true }, |t, m| { tg = Some((t, m)); Ok(()) });
        let (title, body) = mac.unwrap();
        let (t, m) = tg.unwrap();
        assert_eq!(t, telegram::Target { token: "123:fake".into(), chat: 7 });
        assert_eq!(m, telegram::alert(&title, &body, Some("https://x.test/oferta")));
        assert!(m.text.starts_with("FLN → AEP caiu R$ 60: R$ 740\nArgentina"), "{}", m.text);
        assert_eq!(unnotified(&db), 0);
    }

    #[test]
    fn falha_do_telegram_nao_muda_notified_at_nem_o_mac() {
        let (db, _) = pending();
        let mut shown = 0;
        flush_with(&db, |_| { shown += 1; true }, |_, _| Err(anyhow::anyhow!("rede fora")));
        assert_eq!((shown, unnotified(&db)), (1, 0));
    }

    #[test]
    fn mac_falhou_nao_marca_nem_manda_pro_telegram() {
        let (db, _) = pending();
        let mut sent = false;
        flush_with(&db, |_| false, |_, _| { sent = true; Ok(()) });
        assert!(!sent);
        assert_eq!(unnotified(&db), 1);
    }

    #[test]
    fn telegram_desligado_so_mac() {
        let (db, _) = pending();
        db::set_setting(&db.lock().unwrap(), telegram::K_NOTIFY, "0").unwrap();
        let mut sent = false;
        flush_with(&db, |_| true, |_, _| { sent = true; Ok(()) });
        assert!(!sent);
        assert_eq!(unnotified(&db), 0);
    }
}
