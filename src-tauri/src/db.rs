use crate::model::*;
use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;
use std::path::Path;

const MIGRATIONS: &[&str] = &[include_str!("../migrations/001_init.sql"), include_str!("../migrations/002_checks_lines_ok.sql"),
    include_str!("../migrations/003_seed.sql"), include_str!("../migrations/004_params_changed_at.sql"),
    include_str!("../migrations/005_trip_cover.sql"), include_str!("../migrations/006_backfill_trip_cover.sql"),
    include_str!("../migrations/007_bought_and_trip_limit.sql"), include_str!("../migrations/008_home_airport.sql"),
];

pub const COVERS: [&str; 6] = ["praia", "montanha", "cidade", "neve", "mar", "campo"];

/// Capa pronta pelo nome; o mesmo hash do `defaultCover` do front (TripCover.tsx).
pub fn default_cover(name: &str) -> &'static str {
    let h = name.chars().fold(0u32, |h, ch| h.wrapping_mul(31).wrapping_add(ch as u32));
    COVERS[(h % 6) as usize]
}

/// Migração 006: viagens criadas antes de a capa ser gravada ganham a capa do nome (renomear não troca mais).
fn backfill_covers(c: &Connection) -> Result<()> {
    let trips: Vec<(i64, String)> = c.prepare("SELECT id,name FROM trips WHERE cover IS NULL")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
    for (id, name) in trips {
        c.execute("UPDATE trips SET cover=? WHERE id=?", params![default_cover(&name), id])?;
    }
    Ok(())
}

pub fn now() -> String {
    chrono::Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

fn to_s<T: Serialize>(v: &T) -> String {
    serde_json::to_value(v).unwrap().as_str().unwrap().to_string()
}
fn from_s<T: DeserializeOwned>(s: &str) -> Result<T> {
    Ok(serde_json::from_value(Value::String(s.to_string()))?)
}

pub fn open(path: &Path) -> Result<Connection> {
    let mut conn = Connection::open(path)?;
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;")?;
    let v: usize = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(v) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        if i + 1 == 6 { backfill_covers(&tx)? }
        tx.execute_batch(&format!("PRAGMA user_version={}", i + 1))?;
        tx.commit()?;
    }
    // Checagens que ficaram rodando quando o app fechou nunca terminariam.
    conn.execute(
        "UPDATE checks SET status='error',error='Interrompida (o app fechou durante a busca)',finished_at=? WHERE status IS NULL",
        [now()],
    )?;
    prune_offers(&conn)?;
    Ok(conn)
}

/// Cada busca grava todas as ofertas; sem limpeza o banco passa de GBs por ano. Em buscas com mais de 30 dias
/// que não estão entre as 10 últimas do monitor (as que a comparação lê), fica só a mais barata: o gráfico
/// (`daily_min`) continua igual.
pub fn prune_offers(c: &Connection) -> Result<usize> {
    let cutoff = (chrono::Local::now() - chrono::Duration::days(30)).format("%Y-%m-%dT%H:%M:%S").to_string();
    Ok(c.execute(
        "DELETE FROM offers WHERE check_id IN (
           SELECT k.id FROM checks k WHERE k.started_at < ?1
             AND k.id NOT IN (SELECT k2.id FROM checks k2 WHERE k2.monitor_id=k.monitor_id ORDER BY k2.id DESC LIMIT 10))
         AND id IS NOT (SELECT o2.id FROM offers o2 WHERE o2.check_id=offers.check_id AND o2.price_pp IS NOT NULL
                        ORDER BY o2.price_pp, o2.id LIMIT 1)",
        [cutoff],
    )?)
}

pub fn insert_trip(c: &Connection, t: &Trip) -> Result<i64> {
    c.execute(
        "INSERT INTO trips(name,starts_on,ends_on,note,created_at,cover,limit_total) VALUES(?,?,?,?,?,?,?)",
        params![t.name, t.starts_on, t.ends_on, t.note, now(), t.cover.as_deref().unwrap_or(default_cover(&t.name)), t.limit_total],
    )?;
    Ok(c.last_insert_rowid())
}

/// Arquivar a viagem arquiva os monitores dela junto (param de checar e notificar).
pub fn update_trip(c: &Connection, t: &Trip) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    tx.execute(
        "UPDATE trips SET name=?1,starts_on=?2,ends_on=?3,note=?4,archived_at=?5,
         total_alerted=CASE WHEN limit_total IS NOT ?6 THEN NULL ELSE total_alerted END,limit_total=?6 WHERE id=?7",
        params![t.name, t.starts_on, t.ends_on, t.note, t.archived_at, t.limit_total, t.id],
    )?;
    if let Some(at) = &t.archived_at {
        tx.execute("UPDATE monitors SET archived_at=? WHERE trip_id=? AND archived_at IS NULL", params![at, t.id])?;
    }
    Ok(tx.commit()?)
}

/// Viagens não arquivadas.
pub fn list_trips(c: &Connection) -> Result<Vec<Trip>> {
    let mut st = c.prepare(
        "SELECT id,name,starts_on,ends_on,note,created_at,archived_at,cover,limit_total FROM trips
         WHERE archived_at IS NULL ORDER BY id",
    )?;
    let rows = st.query_map([], |r| {
        Ok(Trip {
            id: r.get(0)?, name: r.get(1)?, starts_on: r.get(2)?, ends_on: r.get(3)?,
            note: r.get(4)?, created_at: r.get(5)?, archived_at: r.get(6)?, cover: r.get(7)?, limit_total: r.get(8)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn insert_monitor(c: &Connection, m: &Monitor) -> Result<i64> {
    let t = now();
    c.execute(
        "INSERT INTO monitors(trip_id,kind,title,params_json,limit_pp,created_at,paused_at)
         VALUES(?,?,?,?,?,?,?)",
        params![m.trip_id, to_s(&m.kind), m.title, m.params.to_string(), m.limit_pp, t,
                m.paused.then(|| t.clone())],
    )?;
    Ok(c.last_insert_rowid())
}

/// Atualiza trip_id, título, params, limite e pausa (pausar guarda a hora; já pausado mantém a hora).
/// Mudar os params zera a base (`params_changed_at`): a próxima checagem é uma primeira cotação.
pub fn update_monitor(c: &Connection, m: &Monitor) -> Result<()> {
    c.execute(
        "UPDATE monitors SET trip_id=?1,title=?2,limit_pp=?4,
         params_changed_at=CASE WHEN params_json IS NOT ?3 THEN ?6 ELSE params_changed_at END,params_json=?3,
         paused_at=CASE WHEN ?5 THEN COALESCE(paused_at,?6) ELSE NULL END WHERE id=?7",
        params![m.trip_id, m.title, m.params.to_string(), m.limit_pp, m.paused, now(), m.id],
    )?;
    Ok(())
}

/// Monitores não arquivados; `Some(id)` filtra por viagem, `None` lista todos.
pub fn list_monitors(c: &Connection, trip_id: Option<i64>) -> Result<Vec<Monitor>> {
    let mut st = c.prepare(
        "SELECT id,trip_id,kind,title,params_json,limit_pp,paused_at,bought_at,paid_total,bought_option FROM monitors
         WHERE archived_at IS NULL AND (?1 IS NULL OR trip_id=?1) ORDER BY id",
    )?;
    let rows = st.query_map([trip_id], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get::<_, String>(2)?, r.get(3)?,
            r.get::<_, String>(4)?, r.get(5)?, r.get::<_, Option<String>>(6)?,
            (r.get::<_, Option<String>>(7)?, r.get::<_, Option<i64>>(8)?, r.get(9)?)))
    })?;
    let mut out = vec![];
    for row in rows {
        let (id, trip_id, kind, title, params, limit_pp, paused_at, bought) = row?;
        out.push(Monitor {
            id, trip_id, kind: from_s(&kind)?, title, params: serde_json::from_str(&params)?,
            limit_pp, paused: paused_at.is_some(),
            bought: match bought { (Some(at), Some(paid_total), option_key) => Some(Bought { at, paid_total, option_key }), _ => None },
        });
    }
    Ok(out)
}

/// Marca como comprado (editar a compra mantém a data) ou, com `None`, desfaz.
pub fn set_bought(c: &Connection, id: i64, b: Option<&Bought>) -> Result<()> {
    c.execute("UPDATE monitors SET bought_at=CASE WHEN ?2 IS NULL THEN NULL ELSE COALESCE(bought_at,?1) END,paid_total=?2,bought_option=?3 WHERE id=?4",
              params![now(), b.map(|b| b.paid_total), b.and_then(|b| b.option_key.as_deref()), id])?;
    Ok(())
}

/// Último total da viagem já avisado.
pub fn total_alerted(c: &Connection, trip_id: i64) -> Result<Option<i64>> {
    Ok(c.query_row("SELECT total_alerted FROM trips WHERE id=?", [trip_id], |r| r.get(0))?)
}

pub fn set_total_alerted(c: &Connection, trip_id: i64, total: Option<i64>) -> Result<()> {
    c.execute("UPDATE trips SET total_alerted=? WHERE id=?", params![total, trip_id])?;
    Ok(())
}

/// Ids dos monitores que entram nas buscas (ver `Monitor::watching`).
pub fn unpaused_ids(c: &Connection) -> Result<Vec<i64>> {
    Ok(list_monitors(c, None)?.into_iter().filter(Monitor::watching).map(|m| m.id).collect())
}

/// Checagem que começou depois da última mudança de params do monitor `k.monitor_id`.
const SINCE_PARAMS: &str = "k.started_at >= COALESCE((SELECT params_changed_at FROM monitors WHERE id=k.monitor_id),'')";

pub fn archive_monitor(c: &Connection, id: i64) -> Result<()> {
    c.execute("UPDATE monitors SET archived_at=? WHERE id=?", params![now(), id])?;
    Ok(())
}

pub fn start_check(c: &Connection, monitor_id: i64) -> Result<i64> {
    c.execute("INSERT INTO checks(monitor_id,started_at) VALUES(?,?)", params![monitor_id, now()])?;
    Ok(c.last_insert_rowid())
}

pub fn finish_check(
    c: &Connection, check_id: i64, status: CheckStatus, error: Option<&str>, offers: &[OfferRow],
    lines_ok: Option<&[String]>,
) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    tx.execute(
        "UPDATE checks SET finished_at=?,status=?,error=?,lines_ok=? WHERE id=?",
        params![now(), to_s(&status), error, lines_ok.map(|l| serde_json::to_string(l).unwrap()), check_id],
    )?;
    for o in offers {
        tx.execute(
            "INSERT INTO offers(check_id,option_key,price_pp,price_total,summary,details_json,link,sold_out)
             VALUES(?,?,?,?,?,?,?,?)",
            params![check_id, o.option_key, o.price_pp, o.price_total, o.summary,
                    o.details.to_string(), o.link, o.sold_out],
        )?;
    }
    Ok(tx.commit()?)
}

fn check_from_row(r: &Row) -> rusqlite::Result<(Check, Option<String>)> {
    let status: Option<String> = r.get(4)?;
    Ok((
        Check { id: r.get(0)?, monitor_id: r.get(1)?, started_at: r.get(2)?,
                finished_at: r.get(3)?, status: None, error: r.get(5)?,
                lines_ok: r.get::<_, Option<String>>(6)?.and_then(|s| serde_json::from_str(&s).ok()) },
        status,
    ))
}

/// Última checagem `ok` ou `empty` (base do diff) do monitor com id < `before_check`, com suas ofertas.
pub fn last_ok_offers(
    c: &Connection, monitor_id: i64, before_check: i64,
) -> Result<Option<(Check, Vec<OfferRow>)>> {
    Ok(recent_ok_offers(c, monitor_id, before_check, 1)?.pop())
}

/// Até `n` checagens `ok`/`empty` com id < `before_check` (desde a última mudança de params),
/// da mais recente pra trás, com suas ofertas.
pub fn recent_ok_offers(
    c: &Connection, monitor_id: i64, before_check: i64, n: i64,
) -> Result<Vec<(Check, Vec<OfferRow>)>> {
    let mut st = c.prepare(&format!(
        "SELECT id,monitor_id,started_at,finished_at,status,error,lines_ok FROM checks k
         WHERE monitor_id=? AND id<? AND status IN ('ok','empty') AND {SINCE_PARAMS} ORDER BY id DESC LIMIT ?",
    ))?;
    let checks = st.query_map(params![monitor_id, before_check, n], check_from_row)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut st = c.prepare(
        "SELECT option_key,price_pp,price_total,summary,details_json,link,sold_out
         FROM offers WHERE check_id=? ORDER BY id",
    )?;
    let mut out = vec![];
    for (mut check, status) in checks {
        check.status = status.map(|s| from_s(&s)).transpose()?;
        let rows = st.query_map([check.id], |r| {
            Ok((OfferRow { option_key: r.get(0)?, price_pp: r.get(1)?, price_total: r.get(2)?,
                           summary: r.get(3)?, details: Value::Null, link: r.get(5)?,
                           sold_out: r.get(6)? }, r.get::<_, String>(4)?))
        })?;
        let mut offers = vec![];
        for row in rows {
            let (mut o, d) = row?;
            o.details = serde_json::from_str(&d)?;
            offers.push(o);
        }
        out.push((check, offers));
    }
    Ok(out)
}

pub fn check_offers(c: &Connection, check_id: i64) -> Result<Vec<OfferRow>> {
    let mut st = c.prepare(
        "SELECT option_key,price_pp,price_total,summary,details_json,link,sold_out
         FROM offers WHERE check_id=? ORDER BY id",
    )?;
    let rows = st.query_map([check_id], |r| {
        Ok((OfferRow { option_key: r.get(0)?, price_pp: r.get(1)?, price_total: r.get(2)?,
                       summary: r.get(3)?, details: Value::Null, link: r.get(5)?,
                       sold_out: r.get(6)? }, r.get::<_, String>(4)?))
    })?;
    let mut out = vec![];
    for row in rows {
        let (mut o, d) = row?;
        o.details = serde_json::from_str(&d)?;
        out.push(o);
    }
    Ok(out)
}

/// `Change.notified_at` preenchido grava a mudança já como notificada.
pub fn insert_changes(c: &Connection, changes: &[Change]) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    for ch in changes {
        tx.execute(
            "INSERT INTO changes(monitor_id,option_key,check_id,at,kind,old_pp,new_pp,notified_at)
             VALUES(?,?,?,?,?,?,?,?)",
            params![ch.monitor_id, ch.option_key, ch.check_id, ch.at, to_s(&ch.kind),
                    ch.old_pp, ch.new_pp, ch.notified_at],
        )?;
    }
    Ok(tx.commit()?)
}

fn query_changes(c: &Connection, where_sql: &str, args: &[&dyn rusqlite::ToSql]) -> Result<Vec<Change>> {
    let mut st = c.prepare(&format!(
        "SELECT id,monitor_id,option_key,check_id,at,kind,old_pp,new_pp,notified_at
         FROM changes WHERE {where_sql} ORDER BY at, id"))?;
    let rows = st.query_map(args, |r| {
        Ok((Change { id: r.get(0)?, monitor_id: r.get(1)?, option_key: r.get(2)?, check_id: r.get(3)?,
                     at: r.get(4)?, kind: ChangeKind::First, old_pp: r.get(6)?, new_pp: r.get(7)?,
                     notified_at: r.get(8)? }, r.get::<_, String>(5)?))
    })?;
    let mut out = vec![];
    for row in rows {
        let (mut ch, k) = row?;
        ch.kind = from_s(&k)?;
        out.push(ch);
    }
    Ok(out)
}

/// Mudanças com `at >= ts` (ISO local).
pub fn changes_since(c: &Connection, ts: &str) -> Result<Vec<Change>> {
    query_changes(c, "at>=?", &[&ts])
}

/// Todas as mudanças do monitor, da mais antiga pra mais nova.
pub fn monitor_changes(c: &Connection, monitor_id: i64) -> Result<Vec<Change>> {
    query_changes(c, "monitor_id=?", &[&monitor_id])
}

pub fn unnotified_changes(c: &Connection) -> Result<Vec<Change>> {
    query_changes(c, "notified_at IS NULL", &[])
}

pub fn mark_notified(c: &Connection, ids: &[i64]) -> Result<()> {
    let tx = c.unchecked_transaction()?;
    let t = now();
    for id in ids {
        tx.execute("UPDATE changes SET notified_at=? WHERE id=?", params![t, id])?;
    }
    Ok(tx.commit()?)
}

/// Menor `price_pp` por dia (data local da checagem `ok`) nos últimos `days` dias, desde a última mudança de params.
pub fn daily_min(c: &Connection, monitor_id: i64, days: i64) -> Result<Vec<(String, i64)>> {
    let cutoff = (chrono::Local::now() - chrono::Duration::days(days))
        .format("%Y-%m-%dT%H:%M:%S").to_string();
    let mut st = c.prepare(&format!(
        "SELECT substr(k.started_at,1,10) d, MIN(o.price_pp) FROM offers o
         JOIN checks k ON k.id=o.check_id
         WHERE k.monitor_id=? AND k.status='ok' AND k.started_at>=? AND o.price_pp IS NOT NULL AND {SINCE_PARAMS}
         GROUP BY d ORDER BY d",
    ))?;
    let rows = st.query_map(params![monitor_id, cutoff], |r| Ok((r.get(0)?, r.get(1)?)))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn get_setting(c: &Connection, key: &str) -> Result<Option<String>> {
    Ok(c.query_row("SELECT value FROM settings WHERE key=?", [key], |r| r.get(0)).optional()?)
}

pub fn set_setting(c: &Connection, key: &str, value: &str) -> Result<()> {
    c.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
              params![key, value])?;
    Ok(())
}

/// Banco em memória vazio, pros testes partirem do zero.
#[cfg(test)]
pub fn test_db() -> Connection { open(Path::new(":memory:")).unwrap() }

/// Banco em memória com as viagens de exemplo de tests/fixtures/seed.sql.
#[cfg(test)]
pub fn seeded_db() -> Connection {
    let c = test_db();
    c.execute_batch(include_str!("../tests/fixtures/seed.sql")).unwrap();
    c
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mem() -> Connection { test_db() }

    fn mon(c: &Connection, trip: Option<i64>) -> i64 {
        insert_monitor(c, &Monitor { id: 0, trip_id: trip, kind: Kind::Flight, title: "FLN → GIG".into(),
            params: json!({"o":"FLN"}), limit_pp: Some(500), paused: false, bought: None }).unwrap()
    }
    fn offer(key: &str, pp: i64) -> OfferRow {
        OfferRow { option_key: Some(key.into()), price_pp: Some(pp), price_total: Some(pp * 2),
                   summary: "s".into(), details: json!({"a":1}), link: None, sold_out: false }
    }

    #[test]
    fn migrates_twice() {
        let f = std::env::temp_dir().join(format!("viagens-t-{}.db", std::process::id()));
        drop(open(&f).unwrap());
        let c = open(&f).unwrap();
        let v: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, 8);
        drop(c);
        for e in ["", "-wal", "-shm"] { let _ = std::fs::remove_file(format!("{}{e}", f.display())); }
    }

    #[test]
    fn new_trip_gets_name_cover_and_old_ones_are_backfilled() {
        // mesmos valores do defaultCover do front (TripCover.tsx)
        for (n, cv) in [("Argentina", "neve"), ("Bolívia e Colômbia", "praia"), ("ESL Rio 2027", "montanha"), ("Rio", "mar")] {
            assert_eq!(default_cover(n), cv);
        }
        let c = mem();
        let t = insert_trip(&c, &Trip { id: 0, name: "Rio".into(), starts_on: None, ends_on: None,
            note: None, created_at: String::new(), archived_at: None, cover: None, limit_total: None }).unwrap();
        assert_eq!(list_trips(&c).unwrap()[0].cover.as_deref(), Some("mar"));

        let f = std::env::temp_dir().join(format!("viagens-backfill-{}.db", std::process::id()));
        open(&f).unwrap().execute_batch(include_str!("../tests/fixtures/seed.sql")).unwrap();
        let c = Connection::open(&f).unwrap();
        c.execute_batch("UPDATE trips SET cover=NULL; PRAGMA user_version=5;
            ALTER TABLE monitors DROP COLUMN bought_at; ALTER TABLE monitors DROP COLUMN paid_total; ALTER TABLE monitors DROP COLUMN bought_option;
            ALTER TABLE trips DROP COLUMN limit_total; ALTER TABLE trips DROP COLUMN total_alerted;").unwrap();
        drop(c);
        let c = open(&f).unwrap();
        let covers: Vec<_> = list_trips(&c).unwrap().into_iter().map(|t| (t.name, t.cover)).collect();
        assert_eq!(covers, [("Argentina".to_string(), Some("neve".to_string())), ("Bolívia e Colômbia".to_string(), Some("praia".to_string()))]);
        drop(c);
        for e in ["", "-wal", "-shm"] { let _ = std::fs::remove_file(format!("{}{e}", f.display())); }
        let _ = t;
    }

    #[test]
    fn trips_and_standalone_monitor() {
        let c = mem();
        let t = insert_trip(&c, &Trip { id: 0, name: "Rio".into(), starts_on: None, ends_on: None,
            note: None, created_at: String::new(), archived_at: None, cover: None, limit_total: None }).unwrap();
        let a = mon(&c, None);
        let b = mon(&c, Some(t));
        assert_eq!(list_trips(&c).unwrap().len(), 1);
        let all = list_monitors(&c, None).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].trip_id, None);
        assert_eq!(all[0].params, json!({"o":"FLN"}));
        assert_eq!(list_monitors(&c, Some(t)).unwrap()[0].id, b);
        let mut m = all[0].clone();
        m.paused = true;
        update_monitor(&c, &m).unwrap();
        assert!(list_monitors(&c, None).unwrap().iter().find(|x| x.id == a).unwrap().paused);
    }

    #[test]
    fn last_ok_offers_skips_errors() {
        let c = mem();
        let m = mon(&c, None);
        let c1 = start_check(&c, m).unwrap();
        finish_check(&c, c1, CheckStatus::Ok, None, &[offer("a", 300), offer("b", 200), offer("c", 400)], None).unwrap();
        let c2 = start_check(&c, m).unwrap();
        finish_check(&c, c2, CheckStatus::Error, Some("boom"), &[], None).unwrap();
        let c3 = start_check(&c, m).unwrap();
        let (chk, offers) = last_ok_offers(&c, m, c3).unwrap().unwrap();
        assert_eq!(chk.id, c1);
        assert_eq!(chk.status, Some(CheckStatus::Ok));
        assert_eq!(offers.len(), 3);
        assert_eq!(offers[1].details, json!({"a":1}));
        assert!(last_ok_offers(&c, m, c1).unwrap().is_none());
    }

    #[test]
    fn empty_check_is_a_baseline() {
        let c = mem();
        let m = mon(&c, None);
        let c1 = start_check(&c, m).unwrap();
        finish_check(&c, c1, CheckStatus::Ok, None, &[offer("a", 300)], None).unwrap();
        let c2 = start_check(&c, m).unwrap();
        finish_check(&c, c2, CheckStatus::Empty, None, &[], None).unwrap();
        let c3 = start_check(&c, m).unwrap();
        let (chk, offers) = last_ok_offers(&c, m, c3).unwrap().unwrap();
        assert_eq!((chk.id, chk.status, offers.len()), (c2, Some(CheckStatus::Empty), 0));
        let recent = recent_ok_offers(&c, m, c3, 10).unwrap();
        assert_eq!(recent.iter().map(|(k, o)| (k.id, o.len())).collect::<Vec<_>>(), vec![(c2, 0), (c1, 1)]);
        assert_eq!(recent_ok_offers(&c, m, c3, 1).unwrap().len(), 1);
    }

    #[test]
    fn daily_min_one_point_per_day() {
        let c = mem();
        let m = mon(&c, None);
        for (day, pps) in [("2020-12-13", [300, 250]), ("2020-12-14", [400, 380])] {
            let k = start_check(&c, m).unwrap();
            finish_check(&c, k, CheckStatus::Ok, None, &[offer("a", pps[0]), offer("b", pps[1])], None).unwrap();
            c.execute("UPDATE checks SET started_at=? WHERE id=?", params![format!("{day}T10:00:00"), k]).unwrap();
        }
        let pts = daily_min(&c, m, 3650).unwrap();
        assert_eq!(pts, [("2020-12-13".to_string(), 250), ("2020-12-14".to_string(), 380)]);

        // janela: só o check de agora entra, o de 10 dias atrás fica fora
        let old = (chrono::Local::now() - chrono::Duration::days(10)).format("%Y-%m-%dT%H:%M:%S").to_string();
        let k = start_check(&c, m).unwrap();
        finish_check(&c, k, CheckStatus::Ok, None, &[offer("a", 111)], None).unwrap();
        let m2 = mon(&c, None);
        let k2 = start_check(&c, m2).unwrap();
        finish_check(&c, k2, CheckStatus::Ok, None, &[offer("a", 222)], None).unwrap();
        let k3 = start_check(&c, m2).unwrap();
        finish_check(&c, k3, CheckStatus::Ok, None, &[offer("a", 5)], None).unwrap();
        c.execute("UPDATE checks SET started_at=? WHERE id=?", params![old, k3]).unwrap();
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        assert_eq!(daily_min(&c, m2, 5).unwrap(), [(today, 222)]);
    }

    #[test]
    fn prune_keeps_cheapest_of_old_checks_and_the_last_ten() {
        let c = mem();
        let m = mon(&c, None);
        let mut ks = vec![];
        for i in 0..12 {
            let k = start_check(&c, m).unwrap();
            finish_check(&c, k, CheckStatus::Ok, None, &[offer("a", 300 + i), offer("b", 200 + i), offer("c", 400)], None).unwrap();
            ks.push(k);
        }
        let n = |k: i64| -> i64 { c.query_row("SELECT count(*) FROM offers WHERE check_id=?", [k], |r| r.get(0)).unwrap() };
        assert_eq!(prune_offers(&c).unwrap(), 0); // tudo novo
        let before = daily_min(&c, m, 3650).unwrap();
        c.execute("UPDATE checks SET started_at='2020-01-01T10:00:00'", []).unwrap();
        let before_old = daily_min(&c, m, 100_000).unwrap();
        assert_eq!(prune_offers(&c).unwrap(), 4); // 2 buscas velhas fora das 10 últimas, 2 ofertas cada
        assert_eq!((n(ks[0]), n(ks[1]), n(ks[2]), n(ks[11])), (1, 1, 3, 3));
        let left: i64 = c.query_row("SELECT price_pp FROM offers WHERE check_id=?", [ks[0]], |r| r.get(0)).unwrap();
        assert_eq!(left, 200);
        assert_eq!(daily_min(&c, m, 100_000).unwrap(), before_old);
        assert_eq!(before.len(), 1);
    }

    #[test]
    fn daily_min_ignores_checks_before_params_change() {
        let c = mem();
        let m = mon(&c, None);
        let k = start_check(&c, m).unwrap();
        finish_check(&c, k, CheckStatus::Ok, None, &[offer("a", 100)], None).unwrap();
        c.execute("UPDATE checks SET started_at='2000-01-01T00:00:00' WHERE id=?", [k]).unwrap();
        let mut mo = list_monitors(&c, None).unwrap().remove(0);
        mo.title = "só o título".into();
        update_monitor(&c, &mo).unwrap();
        assert_eq!(daily_min(&c, m, 100_000).unwrap().len(), 1);
        mo.params = json!({"o":"GRU"});
        update_monitor(&c, &mo).unwrap();
        assert!(daily_min(&c, m, 100_000).unwrap().is_empty());
        assert_eq!(list_monitors(&c, None).unwrap()[0].params, json!({"o":"GRU"}));
    }

    #[test]
    fn changes_notified_flow_and_settings() {
        let c = mem();
        let m = mon(&c, None);
        let k = start_check(&c, m).unwrap();
        let ch = |kind, n: Option<&str>| Change { id: None, monitor_id: m, check_id: k, option_key: None,
            kind, old_pp: Some(1), new_pp: Some(2), at: now(), notified_at: n.map(String::from) };
        insert_changes(&c, &[ch(ChangeKind::Down, None), ch(ChangeKind::First, Some("2026-12-14T09:00:00"))]).unwrap();
        let un = unnotified_changes(&c).unwrap();
        assert_eq!(un.len(), 1);
        assert_eq!(un[0].kind, ChangeKind::Down);
        mark_notified(&c, &[un[0].id.unwrap()]).unwrap();
        assert!(unnotified_changes(&c).unwrap().is_empty());
        assert_eq!(changes_since(&c, "2000-01-01T00:00:00").unwrap().len(), 2);
        assert_eq!(changes_since(&c, "2999-01-01T00:00:00").unwrap().len(), 0);
        assert_eq!(get_setting(&c, "x").unwrap(), None);
        set_setting(&c, "x", "1").unwrap();
        set_setting(&c, "x", "2").unwrap();
        assert_eq!(get_setting(&c, "x").unwrap().as_deref(), Some("2"));
    }

    #[test]
    fn archiving_trip_archives_its_monitors() {
        let c = mem();
        let mut t = Trip { id: 0, name: "Rio".into(), starts_on: None, ends_on: None, note: None,
            created_at: String::new(), archived_at: None, cover: None, limit_total: None };
        t.id = insert_trip(&c, &t).unwrap();
        mon(&c, Some(t.id));
        let solo = mon(&c, None);
        t.archived_at = Some(now());
        update_trip(&c, &t).unwrap();
        assert!(list_trips(&c).unwrap().is_empty());
        assert_eq!(list_monitors(&c, None).unwrap().iter().map(|m| m.id).collect::<Vec<_>>(), [solo]);
    }

    #[test]
    fn archive_monitor_hides_it() {
        let c = mem();
        let m = mon(&c, None);
        archive_monitor(&c, m).unwrap();
        assert!(list_monitors(&c, None).unwrap().is_empty());
    }

    #[test]
    fn open_closes_orphaned_checks() {
        let f = std::env::temp_dir().join(format!("viagens-orph-{}.db", std::process::id()));
        let c = open(&f).unwrap();
        let m = mon(&c, None);
        let k = start_check(&c, m).unwrap();
        drop(c);
        let c = open(&f).unwrap();
        let (st, err, fin): (String, String, Option<String>) = c
            .query_row("SELECT status,error,finished_at FROM checks WHERE id=?", [k], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap();
        assert_eq!(st, "error");
        assert!(err.starts_with("Interrompida"));
        assert!(fin.is_some());
        drop(c);
        for e in ["", "-wal", "-shm"] { let _ = std::fs::remove_file(format!("{}{e}", f.display())); }
    }
}
