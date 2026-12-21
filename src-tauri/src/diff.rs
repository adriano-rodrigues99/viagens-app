//! Regras puras de mudança de preço (sem DB, sem I/O).
use crate::model::{Bought, Change, ChangeKind, OfferRow};
use std::collections::{HashMap, HashSet};

/// Menor `price_pp` não esgotado.
pub fn monitor_price(offers: &[OfferRow]) -> Option<i64> {
    offers.iter().filter(|o| !o.sold_out).filter_map(|o| o.price_pp).min()
}

fn change(monitor_id: i64, check_id: i64, at: &str, key: Option<String>, kind: ChangeKind, old: Option<i64>, new: Option<i64>) -> Change {
    Change { id: None, monitor_id, check_id, option_key: key, kind, old_pp: old, new_pp: new, at: at.to_string(), notified_at: None }
}

pub fn flight_changes(monitor_id: i64, prev: Option<&[OfferRow]>, cur: &[OfferRow], partial: bool, check_id: i64, at: &str) -> Vec<Change> {
    let Some(new) = monitor_price(cur) else { return vec![] };
    let mk = |kind, old| vec![change(monitor_id, check_id, at, None, kind, old, Some(new))];
    let Some(prev) = prev else { return mk(ChangeKind::First, None) };
    match monitor_price(prev) {
        None => mk(ChangeKind::First, None), // voos reapareceram
        Some(old) if new < old => mk(ChangeKind::Down, Some(old)),
        Some(old) if new > old && !partial => mk(ChangeKind::Up, Some(old)),
        _ => vec![],
    }
}

/// `costa|ship|cabin|embark` -> `costa|ship|embark`. A Costa não publica esgotado por cabine: cabine (ou o
/// "A partir de" de quando as cabines falham) que some de uma saída que segue à venda não é "esgotou", e ao
/// voltar não é "opção nova". Cobre também a troca "A partir de" <-> cabines da atualização (sem rajada).
fn costa_sailing(key: &str) -> Option<String> {
    let p: Vec<&str> = key.split('|').collect();
    let ["costa", s, _, e] = p[..] else { return None };
    Some(format!("costa|{s}|{e}"))
}

fn costa_sailings(offers: &[OfferRow]) -> HashSet<String> {
    offers.iter().filter_map(|o| costa_sailing(o.option_key.as_deref()?)).collect()
}

pub fn cruise_changes(monitor_id: i64, prev: Option<&[OfferRow]>, cur: &[OfferRow], lines_ok: &[String], first_check: bool, check_id: i64, at: &str) -> Vec<Change> {
    let prev: &[OfferRow] = if first_check { &[] } else { prev.unwrap_or(&[]) };
    let prev_by_key: HashMap<&str, &OfferRow> = prev.iter().filter_map(|o| Some((o.option_key.as_deref()?, o))).collect();
    let cur_keys: HashSet<&str> = cur.iter().filter_map(|o| o.option_key.as_deref()).collect();
    let (prev_sailings, cur_sailings) = (costa_sailings(prev), costa_sailings(cur));
    let mut out = vec![];
    let mut push = |key: &str, kind, old, new| out.push(change(monitor_id, check_id, at, Some(key.to_string()), kind, old, new));
    for o in cur {
        let Some(key) = o.option_key.as_deref() else { continue };
        let before = prev_by_key.get(key);
        let before_price = before.filter(|b| !b.sold_out).and_then(|b| b.price_pp);
        if o.sold_out {
            if before_price.is_some() { push(key, ChangeKind::SoldOut, before_price, None) }
            continue;
        }
        let Some(new) = o.price_pp else { continue };
        match (before, before_price) {
            // MSC esgotada vem com embarque "" (`line|ship|cabin|`); ao voltar tem data na chave
            (None, _) if key.rsplit_once('|').is_some_and(|(stem, _)| {
                prev_by_key.get(format!("{stem}|").as_str()).is_some_and(|b| b.sold_out)
            }) => push(key, ChangeKind::Back, None, Some(new)),
            (None, _) if costa_sailing(key).is_some_and(|s| prev_sailings.contains(&s)) => {}
            (None, _) => push(key, ChangeKind::First, None, Some(new)),
            (Some(b), _) if b.sold_out => push(key, ChangeKind::Back, None, Some(new)),
            (_, Some(old)) if new < old => push(key, ChangeKind::Down, Some(old), Some(new)),
            (_, Some(old)) if new > old => push(key, ChangeKind::Up, Some(old), Some(new)),
            _ => {}
        }
    }
    for p in prev {
        let Some(key) = p.option_key.as_deref() else { continue };
        if costa_sailing(key).is_some_and(|s| cur_sailings.contains(&s)) { continue }
        let line = key.split('|').next().unwrap_or(key);
        if !p.sold_out && p.price_pp.is_some() && !cur_keys.contains(key) && lines_ok.iter().any(|l| l == line) {
            push(key, ChangeKind::SoldOut, p.price_pp, None);
        }
    }
    out
}

/// Nome do hotel na chave `hotel|<nome>|<entrada>|<noites>`: no período a entrada mais barata muda, o hotel não.
pub fn hotel_name(key: &str) -> &str {
    key.split('|').nth(1).unwrap_or(key)
}

/// Hospedagem: como a passagem, só o menor preço por noite do monitor conta; a mudança leva a chave do hotel mais
/// barato (o nome vai pro aviso). Hotel que mexe sem mudar o mínimo não avisa (são ~20 por busca).
/// `partial` (uma data do período falhou): alta não conta, a data mais barata pode ter sido a que falhou.
pub fn hotel_changes(monitor_id: i64, prev: Option<&[OfferRow]>, cur: &[OfferRow], partial: bool, check_id: i64, at: &str) -> Vec<Change> {
    let cheapest = cur.iter().filter(|o| !o.sold_out && o.price_pp.is_some()).min_by(|a, b| a.price_pp.cmp(&b.price_pp).then(a.option_key.cmp(&b.option_key)));
    let Some(best) = cheapest else { return vec![] };
    flight_changes(monitor_id, prev, cur, partial, check_id, at).into_iter()
        .map(|c| Change { option_key: best.option_key.clone(), ..c }).collect()
}

/// Hospedagem já reservada: só conta a mesma opção (hotel, datas) ficar mais barata que o pago e que o último
/// aviso desde a compra. `last` = menor preço por noite já avisado.
pub fn rebook_changes(monitor_id: i64, b: &Bought, last: Option<i64>, cur: &[OfferRow], check_id: i64, at: &str) -> Vec<Change> {
    let Some(o) = cur.iter().find(|o| b.option_key.is_some() && o.option_key == b.option_key && !o.sold_out) else { return vec![] };
    let (Some(pp), Some(total)) = (o.price_pp, o.price_total) else { return vec![] };
    if total >= b.paid_total || last.is_some_and(|l| pp >= l) { return vec![] }
    let paid_pp = (b.paid_total as f64 * pp as f64 / total.max(1) as f64).round() as i64;
    vec![Change { id: None, monitor_id, check_id, option_key: b.option_key.clone(), kind: ChangeKind::Down,
                  old_pp: Some(last.unwrap_or(paid_pp)), new_pp: Some(pp), at: at.into(), notified_at: None }]
}

#[cfg(test)]
mod tests {
    #[test]
    fn rebook_only_when_same_option_beats_paid_and_last_alert() {
        let key = "hotel|A|2027-05-07|3";
        let b = Bought { at: "t".into(), paid_total: 1200, option_key: Some(key.into()) };
        let h = |k: &str, pp: i64| OfferRow { price_total: Some(pp * 3), ..o(Some(k), Some(pp), false) };
        let r = |last, cur: &[OfferRow]| rebook_changes(1, &b, last, cur, 9, "t").into_iter().map(|c| (c.old_pp, c.new_pp)).collect::<Vec<_>>();
        assert_eq!(r(None, &[h("hotel|B|2027-05-07|3", 100), h(key, 360)]), [(Some(400), Some(360))]);
        assert!(r(None, &[h("hotel|B|2027-05-07|3", 100), h(key, 400)]).is_empty());
        assert!(r(Some(360), &[h(key, 360)]).is_empty());
        assert_eq!(r(Some(360), &[h(key, 350)]), [(Some(360), Some(350))]);
        assert!(r(None, &[]).is_empty());
    }

    use super::*;
    use crate::model::ChangeKind;
    use serde_json::json;

    fn o(key: Option<&str>, pp: Option<i64>, sold: bool) -> OfferRow {
        OfferRow { option_key: key.map(String::from), price_pp: pp, price_total: None, summary: String::new(), details: json!({}), link: None, sold_out: sold }
    }
    fn f(pp: i64) -> OfferRow { o(None, Some(pp), false) }
    const MSC: &str = "msc|MSC Seaview|Vista para o mar|";
    const COSTA: &str = "costa|Costa Fascinosa|Interna|";
    fn lines(l: &[&str]) -> Vec<String> { l.iter().map(|s| s.to_string()).collect() }
    fn fc(prev: Option<&[OfferRow]>, cur: &[OfferRow], partial: bool) -> Vec<Change> { flight_changes(1, prev, cur, partial, 9, "t") }
    fn cc(prev: Option<&[OfferRow]>, cur: &[OfferRow], ok: &[&str], first: bool) -> Vec<Change> { cruise_changes(1, prev, cur, &lines(ok), first, 9, "t") }

    #[test]
    fn monitor_price_ignores_sold_out() {
        assert_eq!(monitor_price(&[o(Some("a"), Some(500), true), f(740), f(780)]), Some(740));
        assert_eq!(monitor_price(&[]), None);
    }
    #[test]
    fn flight_first_only_without_prev() {
        let c = fc(None, &[f(780), f(800)], false);
        assert_eq!((c.len(), c[0].kind, c[0].new_pp, c[0].old_pp, c[0].id, c[0].check_id), (1, ChangeKind::First, Some(780), None, None, 9));
    }
    #[test]
    fn flight_equal_nothing() { assert!(fc(Some(&[f(780)]), &[f(780), f(900)], false).is_empty()); }
    #[test]
    fn flight_down() {
        let c = fc(Some(&[f(780)]), &[f(740)], false);
        assert_eq!((c[0].kind, c[0].old_pp, c[0].new_pp, c[0].option_key.clone()), (ChangeKind::Down, Some(780), Some(740), None));
    }
    #[test]
    fn flight_up_unless_partial() {
        let c = fc(Some(&[f(723)]), &[f(735)], false);
        assert_eq!((c[0].kind, c[0].old_pp, c[0].new_pp), (ChangeKind::Up, Some(723), Some(735)));
        assert!(fc(Some(&[f(723)]), &[f(735)], true).is_empty());
    }
    #[test]
    fn flight_reappeared_is_first() {
        let c = fc(Some(&[]), &[f(780)], false);
        assert_eq!((c.len(), c[0].kind, c[0].old_pp, c[0].new_pp), (1, ChangeKind::First, None, Some(780)));
    }
    #[test]
    fn flight_partial_still_reports_down() { assert_eq!(fc(Some(&[f(780)]), &[f(740)], true)[0].kind, ChangeKind::Down); }
    #[test]
    fn flight_empty_cur_nothing() { assert!(fc(Some(&[f(780)]), &[], false).is_empty()); assert!(fc(None, &[], false).is_empty()); }

    fn h(name: &str, checkin: &str, pp: Option<i64>) -> OfferRow {
        o(Some(&format!("hotel|{name}|{checkin}|7")), pp, pp.is_none())
    }
    fn hc(prev: Option<&[OfferRow]>, cur: &[OfferRow], partial: bool) -> Vec<(ChangeKind, Option<i64>, Option<i64>, String)> {
        hotel_changes(1, prev, cur, partial, 9, "t").into_iter()
            .map(|c| (c.kind, c.old_pp, c.new_pp, c.option_key.unwrap())).collect()
    }

    #[test]
    fn hotel_first_is_one_change_for_the_cheapest() {
        let cur = [h("B", "2027-04-21", Some(500)), h("A", "2027-04-21", Some(412)), h("C", "2027-04-21", None)];
        assert_eq!(hc(None, &cur, false), vec![(ChangeKind::First, None, Some(412), "hotel|A|2027-04-21|7".into())]);
        assert_eq!(hc(Some(&[h("A", "2027-04-21", None)]), &cur, false).len(), 1); // antes sem preço: 1ª cotação
        assert!(hc(None, &[], false).is_empty());
    }
    #[test]
    fn hotel_twenty_hotels_moving_with_same_min_is_quiet() {
        let prev: Vec<OfferRow> = (0..20).map(|i| h(&format!("H{i}"), "2027-04-21", Some(400 + i * 10))).collect();
        let cur: Vec<OfferRow> = (0..20).map(|i| h(&format!("H{i}"), "2027-04-21", Some(if i == 0 { 400 } else { 450 + i * 7 }))).collect();
        assert!(hc(Some(&prev), &cur, false).is_empty());
    }
    #[test]
    fn hotel_min_moves_carries_the_cheapest_hotel() {
        let prev = [h("A", "2027-04-21", Some(430)), h("B", "2027-04-21", Some(498))];
        let cur = [h("A", "2027-04-21", Some(450)), h("B", "2027-04-21", Some(412))];
        assert_eq!(hc(Some(&prev), &cur, false), vec![(ChangeKind::Down, Some(430), Some(412), "hotel|B|2027-04-21|7".into())]);
        let up = [h("A", "2027-04-21", Some(440)), h("B", "2027-04-21", Some(498))];
        assert_eq!(hc(Some(&prev), &up, false), vec![(ChangeKind::Up, Some(430), Some(440), "hotel|A|2027-04-21|7".into())]);
        assert!(hc(Some(&prev), &up, true).is_empty()); // parcial: alta não conta
    }

    #[test]
    fn cruise_down_up() {
        let c = cc(Some(&[o(Some(MSC), Some(780), false)]), &[o(Some(MSC), Some(740), false)], &["msc"], false);
        assert_eq!((c[0].kind, c[0].old_pp, c[0].new_pp), (ChangeKind::Down, Some(780), Some(740)));
        let c = cc(Some(&[o(Some(MSC), Some(723), false)]), &[o(Some(MSC), Some(735), false)], &["msc"], false);
        assert_eq!(c[0].kind, ChangeKind::Up);
        assert!(cc(Some(&[o(Some(MSC), Some(723), false)]), &[o(Some(MSC), Some(723), false)], &["msc"], false).is_empty());
    }
    #[test]
    fn cruise_new_key_and_first_check_are_first() {
        let cur = [o(Some(MSC), Some(740), false), o(Some(COSTA), None, true)];
        let c = cc(Some(&[o(Some(COSTA), Some(500), false)]), &cur, &["msc"], false);
        assert_eq!((c.len(), c[0].kind), (2, ChangeKind::First)); // MSC First + Costa SoldOut
        let c = cc(None, &cur, &[], true);
        assert_eq!((c.len(), c[0].kind), (1, ChangeKind::First)); // sold-out nova: nada
    }
    #[test]
    fn cruise_sold_out_flag() {
        let c = cc(Some(&[o(Some(MSC), Some(780), false)]), &[o(Some(MSC), None, true)], &[], false);
        assert_eq!((c[0].kind, c[0].old_pp, c[0].new_pp), (ChangeKind::SoldOut, Some(780), None));
    }
    #[test]
    fn cruise_absent_needs_line_ok() {
        let prev = [o(Some(MSC), Some(780), false), o(Some(COSTA), Some(600), false)];
        let c = cc(Some(&prev), &[], &["msc"], false);
        assert_eq!((c.len(), c[0].kind, c[0].option_key.as_deref()), (1, ChangeKind::SoldOut, Some(MSC)));
        assert!(cc(Some(&prev), &[], &[], false).is_empty());
    }
    #[test]
    fn cruise_real_msc_sold_out_then_dated_is_back() {
        let sold = "msc|MSC Seaview|Vista para o mar|";
        let dated = "msc|MSC Seaview|Vista para o mar|2027-02-08";
        let c = cc(Some(&[o(Some(sold), None, true)]), &[o(Some(dated), Some(7000), false)], &["msc"], false);
        assert_eq!((c.len(), c[0].kind, c[0].old_pp, c[0].new_pp, c[0].option_key.as_deref()), (1, ChangeKind::Back, None, Some(7000), Some(dated)));
    }
    #[test]
    fn cruise_real_msc_dated_keys_vanish_is_sold_out_per_date() {
        let (a, b) = ("msc|MSC Seaview|Vista para o mar|2027-02-08", "msc|MSC Seaview|Vista para o mar|2027-02-14");
        let prev = [o(Some(a), Some(7000), false), o(Some(b), Some(7500), false)];
        let c = cc(Some(&prev), &[], &["msc"], false);
        assert_eq!(c.iter().map(|x| (x.kind, x.old_pp)).collect::<Vec<_>>(), vec![(ChangeKind::SoldOut, Some(7000)), (ChangeKind::SoldOut, Some(7500))]);
    }
    #[test]
    fn cruise_costa_from_to_cabins_is_a_fresh_baseline() {
        let (old, new) = ("costa|Costa Diadema|A partir de|2027-02-06", "costa|Costa Diadema|A partir de|2027-02-13");
        let cab = |c: &str, d: &str, pp| o(Some(&format!("costa|Costa Diadema|{c}|2027-02-{d}")), Some(pp), false);
        // atualização: saída 06/02 vem com cabines; 13/02 falhou e segue "A partir de" (caiu); 20/02 é nova
        let prev = [o(Some(old), Some(4804), false), o(Some(new), Some(5800), false)];
        let cur = [cab("Interna", "06", 5191), cab("Varanda", "06", 7364), cab("Suíte", "06", 14041),
                   o(Some(new), Some(5681), false), cab("Interna", "20", 4900)];
        let c = cc(Some(&prev), &cur, &["costa"], false);
        let got: Vec<_> = c.iter().map(|x| (x.kind, x.option_key.clone().unwrap())).collect();
        assert_eq!(got, vec![(ChangeKind::Down, new.to_string()), (ChangeKind::First, "costa|Costa Diadema|Interna|2027-02-20".into())]);
        // e a volta (cabines falharam): sem "esgotou" das cabines nem "opção nova" do "A partir de"
        let back = [o(Some(old), Some(5000), false)];
        assert!(cc(Some(&cur[..3]), &back, &["costa"], false).is_empty());
        // saída com cabines que some de vez continua avisando
        assert_eq!(cc(Some(&cur[..3]), &[], &["costa"], false).len(), 3);
    }
    #[test]
    fn cruise_costa_cabin_missing_then_back_is_quiet() {
        let k = |c: &str, d: &str| format!("costa|Costa Serena|{c}|2027-02-{d}");
        let all = [o(Some(&k("Interna", "06")), Some(4000), false), o(Some(&k("Suíte", "06")), Some(12000), false),
                   o(Some(&k("Suíte", "13")), Some(13000), false)];
        // a Suíte de 06/02 some, mas a saída segue com Interna: nada; 13/02 some inteira: esgotou
        let less = [o(Some(&k("Interna", "06")), Some(4000), false)];
        let c = cc(Some(&all), &less, &["costa"], false);
        assert_eq!(c.iter().map(|x| (x.kind, x.option_key.clone().unwrap())).collect::<Vec<_>>(), vec![(ChangeKind::SoldOut, k("Suíte", "13"))]);
        // a Suíte de 06/02 volta: continua, sem "opção nova"; a Interna que caiu avisa
        let back = [o(Some(&k("Interna", "06")), Some(3900), false), o(Some(&k("Suíte", "06")), Some(12500), false)];
        let c = cc(Some(&less), &back, &["costa"], false);
        assert_eq!(c.iter().map(|x| (x.kind, x.option_key.clone().unwrap())).collect::<Vec<_>>(), vec![(ChangeKind::Down, k("Interna", "06"))]);
        // MSC não entra na regra: cabine nova numa saída conhecida segue avisando
        let m = |c: &str| o(Some(&format!("msc|MSC Musica|{c}|2027-02-07")), Some(5000), false);
        assert_eq!(cc(Some(&[m("Interna")]), &[m("Interna"), m("Varanda")], &["msc"], false)[0].kind, ChangeKind::First);
    }
    #[test]
    fn cruise_back_and_quiet_sold_out() {
        let c = cc(Some(&[o(Some(MSC), None, true)]), &[o(Some(MSC), Some(700), false)], &["msc"], false);
        assert_eq!((c[0].kind, c[0].old_pp, c[0].new_pp), (ChangeKind::Back, None, Some(700)));
        assert!(cc(Some(&[o(Some(MSC), None, true)]), &[o(Some(MSC), None, true)], &["msc"], false).is_empty());
        assert!(cc(Some(&[o(Some(MSC), None, true)]), &[], &["msc"], false).is_empty());
    }
}
