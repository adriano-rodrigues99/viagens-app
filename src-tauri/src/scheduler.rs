//! Fila de checagens: rodada a cada N horas (laço de 60 s cobre o Mac dormindo) e checagem sob demanda.
use crate::model::*;
use crate::worker::{self, WorkerResult};
use crate::{db, diff};
use anyhow::Result;
use chrono::{DateTime, Local, NaiveDate, Timelike};
use rusqlite::Connection;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Semaphore;

pub trait Events: Send + Sync {
    fn check_started(&self, monitor_id: i64);
    fn check_finished(&self, monitor_id: i64, status: &str);
    fn round_finished(&self);
}

pub type Runner =
    Arc<dyn Fn(Kind, Value, Duration) -> Pin<Box<dyn Future<Output = WorkerResult> + Send>> + Send + Sync>;
pub type Hook = Arc<dyn Fn() + Send + Sync>;

/// Runner de produção: o worker Python.
pub fn worker_runner() -> Runner {
    Arc::new(|kind, input, timeout| Box::pin(async move { worker::run(kind, &input, timeout).await }))
}

/// `now` se a rodada está atrasada (uma vez só, mesmo após vários intervalos), senão o próximo horário.
pub fn next_due(last_round: DateTime<Local>, now: DateTime<Local>, every: chrono::Duration) -> Option<DateTime<Local>> {
    let next = last_round + every;
    Some(if next <= now { now } else { next })
}

pub fn summary_due(last_sent: Option<NaiveDate>, now: DateTime<Local>, hour: u32) -> bool {
    now.hour() >= hour && last_sent != Some(now.date_naive())
}

fn line_of(o: &OfferRow) -> Option<&str> {
    o.option_key.as_deref().map(|k| k.split('|').next().unwrap_or(k))
}

/// Base do cruzeiro, por linha: as ofertas da checagem mais recente em que a linha respondeu
/// (pula as que ela falhou, ex.: a Costa caiu). `lines_ok` NULL = todas responderam.
fn cruise_baseline(params: &Value, recent: &[(Check, Vec<OfferRow>)]) -> Vec<OfferRow> {
    let lines: Vec<&str> = params["lines"].as_array().into_iter().flatten().filter_map(|l| l.as_str()).collect();
    let mut base: Vec<OfferRow> = recent[0].1.iter().filter(|o| !line_of(o).is_some_and(|l| lines.contains(&l))).cloned().collect();
    for line in lines {
        let answered = recent.iter().find(|(k, _)| k.lines_ok.as_ref().is_none_or(|ok| ok.iter().any(|l| l == line)));
        if let Some((_, offers)) = answered {
            base.extend(offers.iter().filter(|o| line_of(o) == Some(line)).cloned());
        }
    }
    base
}

/// Base da passagem: a checagem mais recente sem erro de fonte; uma parcial depois dela (uma fonte caiu)
/// só entra se achou preço menor, que já foi notificado como queda. Sem checagem completa, a mais recente.
fn flight_baseline(recent: &[(Check, Vec<OfferRow>)]) -> Vec<OfferRow> {
    let Some(full) = recent.iter().position(|(k, _)| k.error.is_none()) else { return recent[0].1.clone() };
    let mut base = &recent[full].1;
    for (_, offers) in recent[..full].iter().rev() {
        if let Some(p) = diff::monitor_price(offers) {
            if diff::monitor_price(base).is_none_or(|b| p < b) { base = offers }
        }
    }
    base.clone()
}

fn timeout(m: &Monitor) -> Duration {
    let min = match m.kind {
        Kind::Cruise => 12, // MSC + Costa numa chamada só; 6 portos levam ~3 min num mês calmo
        Kind::Hotel => 10, // o worker para sozinho aos 8 min e devolve o que achou
        Kind::Flight if m.params.get("window").is_some_and(|w| !w.is_null()) => 10,
        Kind::Flight => 3,
    };
    Duration::from_secs(min * 60)
}

fn status_str(s: CheckStatus) -> &'static str {
    match s { CheckStatus::Ok => "ok", CheckStatus::Error => "error", CheckStatus::Empty => "empty" }
}

/// Grava o fim da checagem e as mudanças contra a última checagem ok.
fn record(c: &Connection, m: &Monitor, check_id: i64, res: &WorkerResult) -> Result<CheckStatus> {
    let (offers, errors, lines_ok) = match res {
        WorkerResult::Failed(msg) => {
            db::finish_check(c, check_id, CheckStatus::Error, Some(msg), &[], None)?;
            return Ok(CheckStatus::Error);
        }
        WorkerResult::Ok { offers, errors, lines_ok } => (offers, errors, lines_ok),
    };
    let status = if offers.is_empty() && errors.is_empty() { CheckStatus::Empty } else { CheckStatus::Ok };
    let err = (!errors.is_empty()).then(|| errors.join("\n"));
    db::finish_check(c, check_id, status, err.as_deref(), offers, lines_ok.as_deref())?;
    let recent = db::recent_ok_offers(c, m.id, check_id, 10)?;
    let prev = recent.first().map(|_| match m.kind {
        Kind::Flight | Kind::Hotel => flight_baseline(&recent), // hospedagem: só o mínimo conta, como a passagem
        Kind::Cruise => cruise_baseline(&m.params, &recent),
    });
    let prev = prev.as_deref();
    let at = db::now();
    if let Some(b) = &m.bought {
        let last = db::monitor_changes(c, m.id)?.iter()
            .filter(|ch| ch.at >= b.at && ch.kind == ChangeKind::Down && ch.option_key == b.option_key).filter_map(|ch| ch.new_pp).min();
        db::insert_changes(c, &diff::rebook_changes(m.id, b, last, offers, check_id, &at))?;
        return Ok(status);
    }
    let mut changes = match m.kind {
        Kind::Flight => diff::flight_changes(m.id, prev, offers, !errors.is_empty(), check_id, &at),
        Kind::Cruise => diff::cruise_changes(m.id, prev, offers, lines_ok.as_deref().unwrap_or(&[]),
                                             prev.is_none(), check_id, &at),
        Kind::Hotel => diff::hotel_changes(m.id, prev, offers, !errors.is_empty(), check_id, &at),
    };
    if prev.is_none() {
        // primeira checagem do monitor: registra sem notificar no Mac
        for ch in &mut changes { ch.notified_at = Some(at.clone()) }
    }
    db::insert_changes(c, &changes)?;
    Ok(status)
}

#[derive(Clone)]
pub struct Scheduler(Arc<Inner>);

/// Tira o monitor de `busy` ao sair, mesmo em pânico.
struct Release(Scheduler, i64);
impl Drop for Release {
    fn drop(&mut self) {
        if let Ok(mut busy) = self.0.0.busy.lock() { busy.remove(&self.1); }
    }
}

struct Inner {
    db: Arc<Mutex<Connection>>,
    events: Arc<dyn Events>,
    runner: Runner,
    after_round: Hook,
    daily_summary: Hook,
    busy: Mutex<HashSet<i64>>, // na fila ou rodando
    flights: Semaphore,
    cruises: Semaphore,
    hotels: Semaphore, // um Chrome de hospedagem por vez
}

impl Scheduler {
    pub fn new(db: Arc<Mutex<Connection>>, events: Arc<dyn Events>, runner: Runner, after_round: Hook, daily_summary: Hook) -> Self {
        Scheduler(Arc::new(Inner {
            db, events, runner, after_round, daily_summary,
            busy: Mutex::new(HashSet::new()),
            flights: Semaphore::new(2),
            cruises: Semaphore::new(1),
            hotels: Semaphore::new(1),
        }))
    }

    fn admit(&self, ids: Vec<i64>) -> Vec<i64> {
        let mut busy = self.0.busy.lock().unwrap();
        ids.into_iter().filter(|id| busy.insert(*id)).collect()
    }

    fn setting(&self, key: &str) -> Option<String> {
        db::get_setting(&self.0.db.lock().unwrap(), key).ok().flatten()
    }

    fn set(&self, key: &str, value: &str) {
        if let Err(e) = db::set_setting(&self.0.db.lock().unwrap(), key, value) { eprintln!("scheduler: {key}: {e}") }
    }

    /// Checagem sob demanda; ignora ids já na fila ou rodando. Precisa estar dentro de um runtime tokio.
    pub fn enqueue(&self, ids: Vec<i64>) {
        let ids = self.admit(ids);
        if ids.is_empty() { return }
        let s = self.clone();
        tokio::spawn(async move { s.run_ids(ids).await });
    }

    /// Roda todos os monitores ativos (não pausados).
    pub async fn run_round(&self) {
        self.set("last_round_at", &Local::now().to_rfc3339());
        let active = match db::unpaused_ids(&self.0.db.lock().unwrap()) {
            Ok(ids) => ids,
            Err(e) => { eprintln!("scheduler: list_monitors: {e}"); vec![] }
        };
        let ids = self.admit(active);
        self.run_ids(ids).await;
    }

    /// Roda ids já admitidos; no fim chama `round_finished` e, se nada mais roda, `after_round`.
    async fn run_ids(&self, ids: Vec<i64>) {
        let monitors = db::list_monitors(&self.0.db.lock().unwrap(), None).unwrap_or_default();
        let mut groups: Vec<Vec<Monitor>> = vec![];
        let mut cruise_group: HashMap<String, usize> = HashMap::new();
        let wanted: HashSet<i64> = ids.iter().copied().collect();
        for m in monitors.into_iter().filter(|m| wanted.contains(&m.id)) {
            if m.kind == Kind::Cruise {
                let key = m.params.to_string(); // chaves do objeto saem ordenadas (serde_json sem preserve_order)
                if let Some(&i) = cruise_group.get(&key) { groups[i].push(m); continue }
                cruise_group.insert(key, groups.len());
            }
            groups.push(vec![m]);
        }
        let found: HashSet<i64> = groups.iter().flatten().map(|m| m.id).collect();
        self.0.busy.lock().unwrap().retain(|id| !wanted.contains(id) || found.contains(id)); // sumiram/arquivados
        let handles: Vec<_> = groups.into_iter().map(|g| {
            let s = self.clone();
            tokio::spawn(async move { s.run_group(g).await })
        }).collect();
        for h in handles { let _ = h.await; }
        // uma rodada = um lote de notificações: quem terminar por último manda
        if self.0.busy.lock().unwrap().is_empty() { (self.0.after_round)() }
        self.0.events.round_finished();
    }

    /// Uma chamada do worker para o grupo (1 passagem ou cruzeiros com mesmos lines/ports/month).
    async fn run_group(&self, group: Vec<Monitor>) {
        let sem = match group[0].kind { Kind::Flight => &self.0.flights, Kind::Cruise => &self.0.cruises, Kind::Hotel => &self.0.hotels };
        let _permit = sem.acquire().await.unwrap();
        let mut started = vec![];
        for m in group {
            let release = Release(self.clone(), m.id);
            let check = db::start_check(&self.0.db.lock().unwrap(), m.id);
            match check {
                Ok(check_id) => { self.0.events.check_started(m.id); started.push((m, check_id, release)) }
                Err(e) => eprintln!("scheduler: start_check {}: {e}", m.id),
            }
        }
        let Some((first, ..)) = started.first() else { return };
        let res = (self.0.runner)(first.kind, first.params.clone(), timeout(first)).await;
        for (m, check_id, release) in started {
            let status = {
                let c = self.0.db.lock().unwrap();
                // relê: pode ter sido marcado como comprado durante a busca
                let bought = db::list_monitors(&c, None).ok().and_then(|l| l.into_iter().find(|x| x.id == m.id)).and_then(|x| x.bought);
                record(&c, &Monitor { bought, ..m.clone() }, check_id, &res)
            }.unwrap_or_else(|e| {
                eprintln!("scheduler: record {}: {e}", m.id);
                CheckStatus::Error
            });
            drop(release);
            self.0.events.check_finished(m.id, status_str(status));
        }
    }

    /// Uma batida do laço: resumo diário e rodada quando vencem.
    async fn tick(&self) {
        let now = Local::now();
        let hour = self.setting("summary_hour").and_then(|h| h.parse().ok()).unwrap_or(9);
        let sent = self.setting("summary_sent_on").and_then(|d| d.parse().ok());
        if summary_due(sent, now, hour) {
            self.set("summary_sent_on", &now.date_naive().to_string());
            (self.0.daily_summary)();
        }
        let hours = self.setting("interval_hours").and_then(|h| h.parse().ok()).filter(|h: &i64| *h >= 1).unwrap_or(2);
        let last = self.setting("last_round_at").and_then(|t| DateTime::parse_from_rfc3339(&t).ok());
        let due = match last {
            Some(last) => next_due(last.with_timezone(&Local), now, chrono::Duration::hours(hours)).is_some_and(|t| t <= now),
            None => true,
        };
        if due { self.run_round().await }
    }

    /// Laço que acorda a cada 60 s (cobre o Mac dormindo). Precisa estar dentro de um runtime tokio.
    pub fn spawn_loop(self: Arc<Self>) {
        tokio::spawn(async move {
            loop {
                self.tick().await;
                tokio::time::sleep(Duration::from_secs(60)).await;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;
    use serde_json::json;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn at(h: u32, m: u32) -> DateTime<Local> { Local.with_ymd_and_hms(2026, 12, 14, h, m, 0).unwrap() }

    #[test]
    fn next_due_runs_once_when_late_then_every_interval() {
        let now = at(18, 0);
        let every = chrono::Duration::hours(2);
        assert_eq!(next_due(now - chrono::Duration::hours(9), now, every), Some(now));
        assert_eq!(next_due(now, now, every), Some(now + every));
        assert_eq!(next_due(at(17, 0), now, every), Some(at(19, 0)));
    }

    #[test]
    fn summary_due_after_hour_once_a_day() {
        let today = at(9, 5).date_naive();
        assert!(summary_due(None, at(9, 5), 9));
        assert!(summary_due(Some(today.pred_opt().unwrap()), at(9, 5), 9));
        assert!(!summary_due(Some(today), at(9, 5), 9));
        assert!(!summary_due(None, at(8, 59), 9));
    }

    struct Rec(Mutex<Vec<String>>);
    impl Events for Rec {
        fn check_started(&self, id: i64) { self.0.lock().unwrap().push(format!("start {id}")) }
        fn check_finished(&self, id: i64, st: &str) { self.0.lock().unwrap().push(format!("end {id} {st}")) }
        fn round_finished(&self) { self.0.lock().unwrap().push("round".into()) }
    }

    fn sched(runner: Runner) -> (Scheduler, Arc<Mutex<Connection>>, Arc<Rec>, Arc<AtomicUsize>) {
        let db = Arc::new(Mutex::new(db::test_db()));
        let ev = Arc::new(Rec(Mutex::new(vec![])));
        let flushed = Arc::new(AtomicUsize::new(0));
        let f = flushed.clone();
        let s = Scheduler::new(db.clone(), ev.clone(), runner, Arc::new(move || { f.fetch_add(1, Ordering::SeqCst); }), Arc::new(|| {}));
        (s, db, ev, flushed)
    }

    #[test]
    fn enqueue_skips_queued_or_running() {
        let (s, ..) = sched(worker_runner());
        assert_eq!(s.admit(vec![1]), vec![1]); // 1 rodando
        assert_eq!(s.admit(vec![1, 1, 2]), vec![2]);
    }

    fn offer(key: Option<&str>, pp: i64) -> OfferRow {
        OfferRow { option_key: key.map(String::from), price_pp: Some(pp), price_total: Some(pp * 2),
                   summary: "s".into(), details: json!({}), link: None, sold_out: false }
    }

    /// Runner que devolve os resultados na ordem e conta as chamadas.
    fn scripted(results: Vec<WorkerResult>) -> (Runner, Arc<AtomicUsize>) {
        let q = Arc::new(Mutex::new(std::collections::VecDeque::from(results)));
        let n = Arc::new(AtomicUsize::new(0));
        let n2 = n.clone();
        (Arc::new(move |_, _, _| {
            n2.fetch_add(1, Ordering::SeqCst);
            let r = q.lock().unwrap().pop_front().unwrap();
            Box::pin(async move { r })
        }), n)
    }

    fn add(db: &Arc<Mutex<Connection>>, kind: Kind, params: Value) -> i64 {
        db::insert_monitor(&db.lock().unwrap(), &Monitor { id: 0, trip_id: None, kind, title: "t".into(),
            params, limit_pp: None, paused: false, bought: None }).unwrap()
    }

    fn ok(offers: Vec<OfferRow>, lines_ok: Option<Vec<&str>>) -> WorkerResult {
        WorkerResult::Ok { offers, errors: vec![], lines_ok: lines_ok.map(|l| l.into_iter().map(String::from).collect()) }
    }

    fn all_changes(db: &Arc<Mutex<Connection>>) -> Vec<Change> { db::changes_since(&db.lock().unwrap(), "0").unwrap() }

    #[tokio::test]
    async fn cruises_with_different_guests_are_not_grouped() {
        let (runner, n) = scripted(vec![ok(vec![], Some(vec![])), ok(vec![], Some(vec![]))]);
        let (s, db, ..) = sched(runner);
        add(&db, Kind::Cruise, json!({"lines":["msc"],"ports":["SSZ"],"month":"2027-01","guests":2}));
        add(&db, Kind::Cruise, json!({"lines":["msc"],"ports":["SSZ"],"month":"2027-01","guests":3}));
        s.run_round().await;
        assert_eq!(n.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn flight_back_after_empty_is_a_notifying_first() {
        let (runner, _) = scripted(vec![ok(vec![offer(None, 500)], None), ok(vec![], None), ok(vec![offer(None, 500)], None)]);
        let (s, db, ..) = sched(runner);
        add(&db, Kind::Flight, json!({"o":"FLN"}));
        for _ in 0..3 { s.run_round().await }
        let ch = all_changes(&db);
        assert_eq!(ch.len(), 2);
        assert!(ch[0].notified_at.is_some()); // primeira checagem
        assert_eq!((ch[1].kind, ch[1].notified_at.clone()), (ChangeKind::First, None));
    }

    #[tokio::test]
    async fn first_check_empty_then_priced_notifies() {
        let (runner, _) = scripted(vec![ok(vec![], None), ok(vec![offer(None, 500)], None)]);
        let (s, db, ..) = sched(runner);
        add(&db, Kind::Flight, json!({"o":"FLN"}));
        s.run_round().await;
        s.run_round().await;
        let ch = all_changes(&db);
        assert_eq!(ch.len(), 1);
        assert_eq!((ch[0].kind, ch[0].notified_at.clone()), (ChangeKind::First, None));
    }

    #[tokio::test]
    async fn cruise_line_missing_once_keeps_its_baseline() {
        let both = || vec![offer(Some("msc|a|b|2027-01-10"), 700), offer(Some("costa|c|d|2027-01-12"), 800)];
        let (runner, _) = scripted(vec![
            ok(both(), Some(vec!["msc", "costa"])),
            WorkerResult::Ok { offers: vec![offer(Some("msc|a|b|2027-01-10"), 700)], errors: vec!["costa caiu".into()],
                               lines_ok: Some(vec!["msc".into()]) },
            ok(both(), Some(vec!["msc", "costa"])),
        ]);
        let (s, db, ..) = sched(runner);
        add(&db, Kind::Cruise, json!({"lines":["msc","costa"],"ports":["SSZ"],"month":"2027-01","guests":2}));
        s.run_round().await;
        let first = all_changes(&db).len();
        s.run_round().await;
        s.run_round().await;
        assert_eq!(all_changes(&db).len(), first); // nada nas rodadas 2 e 3
    }

    #[tokio::test]
    async fn cruise_line_ok_but_empty_is_not_backfilled() {
        let msc = || offer(Some("msc|a|b|2027-01-10"), 700);
        let both = Some(vec!["msc", "costa"]);
        let (runner, _) = scripted(vec![
            ok(vec![msc(), offer(Some("costa|c|d|2027-01-12"), 800)], both.clone()),
            ok(vec![msc()], both.clone()), // costa respondeu e não tem nada
            ok(vec![msc()], both.clone()),
            ok(vec![msc(), offer(Some("costa|c|d|2027-01-12"), 900)], both.clone()),
        ]);
        let (s, db, ..) = sched(runner);
        add(&db, Kind::Cruise, json!({"lines":["msc","costa"],"ports":["SSZ"],"month":"2027-01","guests":2}));
        s.run_round().await;
        let first = all_changes(&db).len();
        let kinds = |db: &Arc<Mutex<Connection>>| all_changes(db)[first..].iter().map(|c| c.kind).collect::<Vec<_>>();
        s.run_round().await;
        assert_eq!(kinds(&db), vec![ChangeKind::SoldOut]);
        s.run_round().await;
        assert_eq!(kinds(&db), vec![ChangeKind::SoldOut]); // sem repetir
        s.run_round().await;
        assert_eq!(kinds(&db), vec![ChangeKind::SoldOut, ChangeKind::First]); // não Up contra 800
    }

    fn partial(offers: Vec<OfferRow>) -> WorkerResult {
        WorkerResult::Ok { offers, errors: vec!["kiwi caiu".into()], lines_ok: None }
    }

    /// Roda uma checagem por resultado e devolve as mudanças depois da primeira checagem.
    async fn flight_changes_after_first(results: Vec<WorkerResult>) -> Vec<Change> {
        let n = results.len();
        let (runner, _) = scripted(results);
        let (s, db, ..) = sched(runner);
        add(&db, Kind::Flight, json!({"o":"FLN"}));
        s.run_round().await;
        let first = all_changes(&db).len();
        for _ in 1..n { s.run_round().await }
        all_changes(&db)[first..].to_vec()
    }

    #[tokio::test]
    async fn partial_flight_check_is_not_the_baseline() {
        let ch = flight_changes_after_first(vec![ok(vec![offer(None, 500)], None), partial(vec![offer(None, 600)]),
                                                 ok(vec![offer(None, 500)], None)]).await;
        assert!(ch.is_empty(), "{ch:?}");
    }

    #[tokio::test]
    async fn partial_flight_check_without_offers_is_not_an_empty_baseline() {
        let ch = flight_changes_after_first(vec![ok(vec![offer(None, 500)], None), partial(vec![]),
                                                 ok(vec![offer(None, 500)], None)]).await;
        assert!(ch.is_empty(), "{ch:?}");
    }

    #[tokio::test]
    async fn real_rise_across_a_partial_check_is_one_up() {
        let ch = flight_changes_after_first(vec![ok(vec![offer(None, 500)], None), partial(vec![offer(None, 600)]),
                                                 ok(vec![offer(None, 600)], None)]).await;
        assert_eq!(ch.iter().map(|c| (c.kind, c.old_pp, c.new_pp)).collect::<Vec<_>>(),
                   vec![(ChangeKind::Up, Some(500), Some(600))]);
    }

    #[tokio::test]
    async fn drop_seen_in_a_partial_check_is_not_repeated() {
        let ch = flight_changes_after_first(vec![ok(vec![offer(None, 500)], None), partial(vec![offer(None, 400)]),
                                                 ok(vec![offer(None, 400)], None)]).await;
        assert_eq!(ch.iter().map(|c| (c.kind, c.new_pp)).collect::<Vec<_>>(), vec![(ChangeKind::Down, Some(400))]);
    }

    fn hotel(name: &str, pp: i64) -> OfferRow { offer(Some(&format!("hotel|{name}|2027-04-21|7")), pp) }

    #[tokio::test]
    async fn hotel_only_the_min_notifies_and_partial_is_not_baseline() {
        let (runner, _) = scripted(vec![
            ok(vec![hotel("A", 430), hotel("B", 500)], None),
            ok(vec![hotel("A", 430), hotel("B", 600)], None), // B mexeu, o mínimo não: nada
            partial(vec![hotel("A", 480), hotel("B", 600)]), // uma data falhou: "alta" não conta nem vira base
            ok(vec![hotel("A", 430), hotel("B", 410)], None), // mínimo caiu: uma queda, com o hotel B
        ]);
        let (s, db, ..) = sched(runner);
        add(&db, Kind::Hotel, json!({"place":"Palermo","checkin":"2027-04-21","checkout":"2027-04-28"}));
        for _ in 0..4 { s.run_round().await }
        let ch = all_changes(&db);
        assert_eq!(ch.iter().map(|c| (c.kind, c.old_pp, c.new_pp, c.option_key.clone().unwrap(), c.notified_at.is_some())).collect::<Vec<_>>(), vec![
            (ChangeKind::First, None, Some(430), "hotel|A|2027-04-21|7".into(), true),
            (ChangeKind::Down, Some(430), Some(410), "hotel|B|2027-04-21|7".into(), false),
        ]);
    }

    #[tokio::test]
    async fn bought_stops_or_watches_only_the_booked_hotel() {
        let full = |name: &str, pp: i64| OfferRow { price_total: Some(pp * 3), ..offer(Some(&format!("hotel|{name}|2027-05-07|3")), pp) };
        let (runner, n) = scripted(vec![ok(vec![full("A", 400), full("B", 300)], None), ok(vec![full("A", 360), full("B", 100)], None),
                                        ok(vec![full("A", 360), full("B", 90)], None)]);
        let (s, db, ..) = sched(runner);
        let id = add(&db, Kind::Hotel, json!({}));
        s.run_round().await;
        let buy = |option_key: Option<&str>| db::set_bought(&db.lock().unwrap(), id,
            Some(&Bought { at: String::new(), paid_total: 1200, option_key: option_key.map(String::from) })).unwrap();
        buy(None);
        s.run_round().await;
        assert_eq!(n.load(Ordering::SeqCst), 1); // comprado sem vigiar: não busca
        buy(Some("hotel|A|2027-05-07|3"));
        s.run_round().await;
        s.run_round().await;
        let ch: Vec<_> = all_changes(&db).into_iter().skip(1).collect();
        assert_eq!(ch.iter().map(|c| (c.old_pp, c.new_pp, c.notified_at.is_none())).collect::<Vec<_>>(), [(Some(400), Some(360), true)]);
        let m = db::list_monitors(&db.lock().unwrap(), None).unwrap().remove(0);
        let (t, b) = crate::notify::change_text(&ch[0], &m, None, None);
        assert_eq!(t, "A está R$ 120 mais barato que a sua reserva");
        assert_eq!(b, "t. Você pagou R$ 1.200, agora sai R$ 1.080. Se der pra cancelar grátis, reserve de novo.");
    }

    #[test]
    fn hotel_timeout_is_above_the_worker_budget() {
        let m = Monitor { id: 1, trip_id: None, kind: Kind::Hotel, title: "t".into(), params: json!({}), limit_pp: None, paused: false, bought: None };
        assert_eq!(timeout(&m), Duration::from_secs(600));
    }

    #[tokio::test]
    async fn editing_params_resets_the_baseline() {
        let (runner, _) = scripted(vec![ok(vec![offer(None, 500)], None), ok(vec![offer(None, 400)], None)]);
        let (s, db, ..) = sched(runner);
        let id = add(&db, Kind::Flight, json!({"o":"FLN"}));
        s.run_round().await;
        let first = all_changes(&db).len();
        {
            let c = db.lock().unwrap();
            let mut m = db::list_monitors(&c, None).unwrap().remove(0);
            m.params = json!({"o":"GRU"});
            db::update_monitor(&c, &m).unwrap();
            // a checagem antiga começou antes da edição
            c.execute("UPDATE checks SET started_at='2000-01-01T00:00:00' WHERE monitor_id=?", [id]).unwrap();
        }
        s.run_round().await;
        let ch = &all_changes(&db)[first..];
        assert_eq!(ch.len(), 1);
        assert_eq!(ch[0].kind, ChangeKind::First);
        assert!(ch[0].notified_at.is_some()); // primeira cotação silenciosa
    }

    #[tokio::test]
    async fn editing_title_or_limit_keeps_the_baseline() {
        let (runner, _) = scripted(vec![ok(vec![offer(None, 500)], None), ok(vec![offer(None, 400)], None)]);
        let (s, db, ..) = sched(runner);
        let id = add(&db, Kind::Flight, json!({"o":"FLN"}));
        s.run_round().await;
        let first = all_changes(&db).len();
        {
            let c = db.lock().unwrap();
            c.execute("UPDATE checks SET started_at='2000-01-01T00:00:00' WHERE monitor_id=?", [id]).unwrap();
            let mut m = db::list_monitors(&c, None).unwrap().remove(0);
            m.title = "outro".into();
            m.limit_pp = Some(300);
            db::update_monitor(&c, &m).unwrap();
        }
        s.run_round().await;
        let ch = &all_changes(&db)[first..];
        assert_eq!(ch.iter().map(|c| (c.kind, c.notified_at.is_none())).collect::<Vec<_>>(), vec![(ChangeKind::Down, true)]);
    }

    #[tokio::test]
    async fn overlapping_runs_flush_notifications_once() {
        let runner: Runner = Arc::new(|_, input: Value, _| Box::pin(async move {
            if input["o"] == "SLOW" { tokio::time::sleep(Duration::from_millis(150)).await }
            WorkerResult::Ok { offers: vec![offer(None, 500)], errors: vec![], lines_ok: None }
        }));
        let (s, db, _, flushed) = sched(runner);
        let slow = add(&db, Kind::Flight, json!({"o":"SLOW"}));
        let fast = add(&db, Kind::Flight, json!({"o":"FAST"}));
        let s2 = s.clone();
        let h = tokio::spawn(async move { let ids = s2.admit(vec![slow]); s2.run_ids(ids).await });
        tokio::time::sleep(Duration::from_millis(30)).await;
        let ids = s.admit(vec![fast]);
        s.run_ids(ids).await;
        assert_eq!(flushed.load(Ordering::SeqCst), 0); // a lenta ainda roda
        h.await.unwrap();
        assert_eq!(flushed.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn round_groups_cruises_and_records_checks() {
        let calls = Arc::new(Mutex::new(vec![]));
        let c2 = calls.clone();
        let runner: Runner = Arc::new(move |kind, input: Value, timeout| {
            c2.lock().unwrap().push((kind, input.clone(), timeout));
            Box::pin(async move {
                match (kind, input["o"].as_str()) {
                    (Kind::Flight, Some("BAD")) => WorkerResult::Failed("caiu".into()),
                    (Kind::Flight, _) => WorkerResult::Ok { offers: vec![offer(None, 500)], errors: vec![], lines_ok: None },
                    (Kind::Cruise, _) => WorkerResult::Ok { offers: vec![offer(Some("msc|a|b|2027-01-10"), 700)],
                                                            errors: vec![], lines_ok: Some(vec!["msc".into()]) },
                    (Kind::Hotel, _) => WorkerResult::Ok { offers: vec![], errors: vec![], lines_ok: None },
                }
            })
        });
        let (s, db, ev, flushed) = sched(runner);
        let ids: Vec<i64> = {
            let c = db.lock().unwrap();
            let cruise = json!({"lines":["msc"],"ports":["SSZ"],"month":"2027-01","guests":2});
            let mons = [
                (Kind::Flight, json!({"o":"FLN","window":3}), false),
                (Kind::Flight, json!({"o":"BAD"}), false),
                (Kind::Cruise, cruise.clone(), false),
                (Kind::Cruise, cruise, false),
                (Kind::Flight, json!({"o":"X"}), true), // pausado
            ];
            mons.into_iter().map(|(kind, params, paused)| db::insert_monitor(&c, &Monitor {
                id: 0, trip_id: None, kind, title: "t".into(), params, limit_pp: None, bought: None, paused }).unwrap()).collect()
        };
        s.run_round().await;

        let calls = calls.lock().unwrap();
        assert_eq!(calls.len(), 3);
        let t = |k: Kind, o: Option<&str>| calls.iter().find(|(kk, i, _)| *kk == k && i["o"].as_str() == o).unwrap().2;
        assert_eq!(t(Kind::Flight, Some("FLN")), Duration::from_secs(600));
        assert_eq!(t(Kind::Flight, Some("BAD")), Duration::from_secs(180));
        assert_eq!(t(Kind::Cruise, None), Duration::from_secs(720));

        let c = db.lock().unwrap();
        let checks: Vec<(i64, String, Option<String>)> = c.prepare("SELECT monitor_id,status,error FROM checks ORDER BY monitor_id")
            .unwrap().query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap().map(|r| r.unwrap()).collect();
        assert_eq!(checks, vec![(ids[0], "ok".into(), None), (ids[1], "error".into(), Some("caiu".into())),
                                (ids[2], "ok".into(), None), (ids[3], "ok".into(), None)]);
        let changes = db::changes_since(&c, "0").unwrap();
        let mut mids: Vec<i64> = changes.iter().map(|ch| ch.monitor_id).collect();
        mids.sort();
        assert_eq!(mids, vec![ids[0], ids[2], ids[3]]); // nada pro que falhou
        assert!(changes.iter().all(|ch| ch.kind == ChangeKind::First && ch.notified_at.is_some()));
        assert!(db::get_setting(&c, "last_round_at").unwrap().is_some());

        assert_eq!(flushed.load(Ordering::SeqCst), 1);
        let ev = ev.0.lock().unwrap();
        assert_eq!(ev.iter().filter(|e| e.starts_with("start")).count(), 4);
        assert!(ev.contains(&format!("end {} error", ids[1])));
        assert_eq!(ev.last().unwrap(), "round");
        assert!(s.0.busy.lock().unwrap().is_empty());
    }
}
