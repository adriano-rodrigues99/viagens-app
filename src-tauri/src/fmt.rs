//! Equivalentes em Rust de src/lib/format.ts.

/// Reais inteiros, milhar com ponto: 1234 -> "R$ 1.234".
pub fn brl(n: i64) -> String {
    let digits = n.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push('.');
        }
        out.push(ch);
    }
    format!("R$ {}{}", if n < 0 { "-" } else { "" }, out)
}

fn part(iso: &str, a: usize, b: usize) -> &str {
    iso.get(a..b).unwrap_or("")
}

/// "2027-05-10" -> "10/05"
pub fn data_curta(iso: &str) -> String {
    format!("{}/{}", part(iso, 8, 10), part(iso, 5, 7))
}

/// "06 → 10/05" no mesmo mês; "28/04 → 02/05" em meses diferentes.
pub fn intervalo(ida: &str, volta: &str) -> String {
    if part(ida, 5, 7) == part(volta, 5, 7) {
        format!("{} → {}", part(ida, 8, 10), data_curta(volta))
    } else {
        format!("{} → {}", data_curta(ida), data_curta(volta))
    }
}

/// "1 noite" / "7 noites".
pub fn noites(n: i64) -> String {
    format!("{n} {}", if n == 1 { "noite" } else { "noites" })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn brl_agrupa_milhar() {
        assert_eq!(brl(0), "R$ 0");
        assert_eq!(brl(740), "R$ 740");
        assert_eq!(brl(1234), "R$ 1.234");
        assert_eq!(brl(1234567), "R$ 1.234.567");
    }

    #[test]
    fn datas() {
        assert_eq!(data_curta("2027-02-27"), "27/02");
        assert_eq!(intervalo("2027-05-06", "2027-05-10"), "06 → 10/05");
        assert_eq!(intervalo("2027-04-28", "2027-05-02"), "28/04 → 02/05");
        assert_eq!((noites(1), noites(7)), ("1 noite".into(), "7 noites".into()));
    }
}
