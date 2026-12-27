//! Reading a bank CSV file. The file is untrusted: sizes are capped, every row
//! is either parsed or rejected with a reason, and none is dropped.

use crate::MAX_CENTS;
use hfi_calc::Date;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const MAX_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_ROWS: usize = 20_000;
pub const MAX_COLUMNS: usize = 60;
pub const MAX_FIELD: usize = 1_000;

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum DateFormat {
    #[default]
    MonthDayYear,
    YearMonthDay,
    DayMonthYear,
}

/// Which columns hold what. Columns count from zero.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Mapping {
    /// Lines above the data, including the heading line.
    pub skip_lines: usize,
    pub date: usize,
    pub date_format: DateFormat,
    pub description: usize,
    pub memo: Option<usize>,
    /// A single signed column, or else `money_out` and `money_in`.
    pub amount: Option<usize>,
    pub money_out: Option<usize>,
    pub money_in: Option<usize>,
    /// The file shows spending as positive (common for credit cards).
    pub flip_sign: bool,
    /// The bank's own transaction number.
    pub external_id: Option<usize>,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Parsed {
    pub date: String,
    pub description: String,
    pub memo: String,
    /// Positive is money into the account.
    pub amount: i64,
    pub external_id: String,
    /// Same date, amount and description; `occurrence` counts repeats from 0.
    pub fingerprint: String,
    pub occurrence: usize,
}

#[derive(Clone, Debug)]
pub struct Row {
    /// Line in the file, from 1.
    pub line: u64,
    pub raw: Vec<String>,
    pub parsed: Result<Parsed, String>,
}

fn reader(text: &str) -> csv::Reader<&[u8]> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    // Semicolon or tab files are recognised from the first line.
    let first = text.lines().next().unwrap_or("");
    let count = |c: char| first.matches(c).count();
    let delimiter = b";\t"
        .iter()
        .copied()
        .find(|&d| count(char::from(d)) > count(','))
        .unwrap_or(b',');
    csv::ReaderBuilder::new()
        .has_headers(false)
        .flexible(true)
        .delimiter(delimiter)
        .from_reader(text.as_bytes())
}

/// Every record with its line number, or why the whole file is refused.
pub fn records(text: &str) -> Result<Vec<(u64, Vec<String>)>, &'static str> {
    if text.len() > MAX_BYTES {
        return Err("The file is larger than 5 MB");
    }
    if text.contains('\0') {
        return Err("This is not a text file");
    }
    let mut out = Vec::new();
    for record in reader(text).records() {
        let record = record.map_err(|_| "The file could not be read as CSV")?;
        if record.len() > MAX_COLUMNS || record.iter().any(|f| f.chars().count() > MAX_FIELD) {
            return Err("A row has too many columns or a very long field");
        }
        if out.len() >= MAX_ROWS {
            return Err("The file has more than 20,000 rows; split it");
        }
        let line = record.position().map_or(0, |p| p.line());
        out.push((line, record.iter().map(str::to_string).collect()));
    }
    Ok(out)
}

/// The first rows, for choosing columns.
pub fn sample(text: &str) -> Result<Vec<Vec<String>>, &'static str> {
    Ok(records(text)?.into_iter().take(6).map(|(_, r)| r).collect())
}

/// Removes control characters and defuses text a spreadsheet would run.
pub fn clean(text: &str) -> String {
    let flat: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let words = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    let short: String = words.chars().take(490).collect();
    if short.starts_with(['=', '+', '@']) {
        format!("'{short}")
    } else {
        short
    }
}

fn parse_date(text: &str, format: DateFormat) -> Option<Date> {
    let parts: Vec<&str> = text.trim().split(['/', '-', '.']).collect();
    if parts.len() != 3
        || parts
            .iter()
            .any(|p| p.is_empty() || p.len() > 4 || !p.bytes().all(|b| b.is_ascii_digit()))
    {
        return None;
    }
    let (y, m, d) = match format {
        DateFormat::MonthDayYear => (parts[2], parts[0], parts[1]),
        DateFormat::YearMonthDay => (parts[0], parts[1], parts[2]),
        DateFormat::DayMonthYear => (parts[2], parts[1], parts[0]),
    };
    let year: i64 = match y.len() {
        4 => y.parse().ok()?,
        2 => 2000 + y.parse::<i64>().ok()?,
        _ => return None,
    };
    Date::new(year, m.parse().ok()?, d.parse().ok()?)
}

/// US style: `-1,234.50`, `$5`, `(12.00)`, `12.00-`. Blank is `None`.
pub fn parse_amount(text: &str) -> Result<Option<i64>, &'static str> {
    const BAD: &str = "amount is not a number with at most two decimals";
    let mut s = text.trim();
    if s.is_empty() {
        return Ok(None);
    }
    let mut negative = false;
    if let Some(inner) = s.strip_prefix('(').and_then(|r| r.strip_suffix(')')) {
        (negative, s) = (true, inner.trim());
    }
    let mut s: String = s.chars().filter(|c| *c != '$' && *c != ' ').collect();
    for sign in ['-', '+'] {
        if let Some(rest) = s.strip_prefix(sign).or_else(|| s.strip_suffix(sign)) {
            if negative {
                return Err(BAD);
            }
            negative = sign == '-';
            s = rest.to_string();
        }
    }
    let (whole, fraction) = s.split_once('.').unwrap_or((&s, ""));
    // Commas are accepted only as thousands separators, so "1,50" is refused.
    let groups: Vec<&str> = whole.split(',').collect();
    if groups.len() > 1
        && (groups[0].is_empty() || groups[0].len() > 3 || groups[1..].iter().any(|g| g.len() != 3))
    {
        return Err(BAD);
    }
    let digits = groups.concat();
    let numeric = |t: &str| t.bytes().all(|b| b.is_ascii_digit());
    if (digits.is_empty() && fraction.is_empty())
        || !numeric(&digits)
        || !numeric(fraction)
        || fraction.len() > 2
        || digits.len() > 12
    {
        return Err(BAD);
    }
    let units: i64 = if digits.is_empty() {
        0
    } else {
        digits.parse().map_err(|_| BAD)?
    };
    let cents: i64 = format!("{fraction:0<2}").parse().map_err(|_| BAD)?;
    let value = units * 100 + cents;
    if value > MAX_CENTS {
        return Err("amount is too large");
    }
    Ok(Some(if negative { -value } else { value }))
}

pub fn fingerprint(date: &str, amount: i64, description: &str) -> String {
    let words: String = description
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect();
    format!("{date}|{amount}|{words}")
}

fn parse_row(raw: &[String], map: &Mapping) -> Result<Parsed, String> {
    let field = |i: usize| {
        raw.get(i)
            .map(String::as_str)
            .ok_or_else(|| format!("column {} is missing", i + 1))
    };
    let optional = |i: Option<usize>| i.and_then(|i| raw.get(i)).map_or("", String::as_str);
    let date = parse_date(field(map.date)?, map.date_format)
        .ok_or("date is not a real date in the chosen format")?
        .text();
    let mut amount = match map.amount {
        Some(i) => parse_amount(field(i)?)?.ok_or("amount is blank")?,
        None => {
            let out = parse_amount(optional(map.money_out))?;
            let into = parse_amount(optional(map.money_in))?;
            match (out, into) {
                (Some(o), None) => -o.abs(),
                (None, Some(i)) => i.abs(),
                (Some(o), Some(0)) => -o.abs(),
                (Some(0), Some(i)) => i.abs(),
                (None, None) => return Err("both amount columns are blank".into()),
                _ => return Err("both amount columns have a value".into()),
            }
        }
    };
    if map.flip_sign {
        amount = -amount;
    }
    if amount == 0 {
        return Err("amount is zero".into());
    }
    let description = clean(field(map.description)?);
    let print = fingerprint(&date, amount, &description);
    Ok(Parsed {
        date,
        memo: clean(optional(map.memo)),
        amount,
        external_id: optional(map.external_id).trim().to_string(),
        description,
        fingerprint: print,
        occurrence: 0,
    })
}

pub fn parse(text: &str, map: &Mapping) -> Result<Vec<Row>, &'static str> {
    if map.amount.is_none() && map.money_out.is_none() && map.money_in.is_none() {
        return Err("Choose the amount column");
    }
    let mut seen: HashMap<String, usize> = HashMap::new();
    Ok(records(text)?
        .into_iter()
        .skip(map.skip_lines)
        .filter(|(_, raw)| raw.iter().any(|f| !f.trim().is_empty()))
        .map(|(line, raw)| {
            let mut parsed = parse_row(&raw, map);
            if let Ok(p) = &mut parsed {
                let n = seen.entry(p.fingerprint.clone()).or_insert(0);
                p.occurrence = *n;
                *n += 1;
            }
            Row { line, raw, parsed }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mapping() -> Mapping {
        Mapping {
            skip_lines: 1,
            date: 0,
            description: 1,
            amount: Some(2),
            ..Mapping::default()
        }
    }

    #[test]
    fn amounts() {
        for (text, cents) in [
            ("-1,234.50", -123_450),
            ("$5", 500),
            ("(12.00)", -1_200),
            ("12.00-", -1_200),
            ("+.5", 50),
            ("-$3.07", -307),
        ] {
            assert_eq!(parse_amount(text), Ok(Some(cents)), "{text}");
        }
        assert_eq!(parse_amount("  "), Ok(None));
        for bad in [
            "1,50",
            "1.234,56",
            "12.345",
            "abc",
            "--5",
            "(-5)",
            "1e3",
            "=1+1",
            "9999999999999",
        ] {
            assert!(parse_amount(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn every_row_is_parsed_or_rejected_with_a_reason() {
        let text = "Date,Description,Amount\n01/05/2027,Coffee,-4.50\n\n02/30/2027,Bad date,-1\n01/06/2027,Zero,0\n01/07/2027\n01/05/2027,COFFEE ,-4.50\n";
        let rows = parse(text, &mapping()).expect("file");
        assert_eq!(rows.len(), 5);
        assert_eq!(rows.iter().filter(|r| r.parsed.is_err()).count(), 3);
        let second = rows[4].parsed.as_ref().expect("row");
        // Same day, amount and words: a second purchase, not a copy.
        assert_eq!(second.occurrence, 1);
        assert_eq!(second.date, "2027-01-05");
    }

    #[test]
    fn layouts() {
        let two_columns = Mapping {
            amount: None,
            money_out: Some(2),
            money_in: Some(3),
            date_format: DateFormat::YearMonthDay,
            ..mapping()
        };
        let rows = parse(
            "\u{feff}d;what;out;in\n2027-01-05;Rent;900,00;\n2027-01-06;\"Pay; net\";;1500.00\n",
            &two_columns,
        )
        .expect("file");
        assert!(
            rows[0].parsed.is_err(),
            "decimal comma is refused, not misread"
        );
        assert_eq!(rows[1].parsed.as_ref().expect("row").amount, 150_000);
        let card = Mapping {
            flip_sign: true,
            date_format: DateFormat::DayMonthYear,
            ..mapping()
        };
        let rows = parse("h\n31/01/27,Shop,10\n", &card).expect("file");
        let p = rows[0].parsed.as_ref().expect("row");
        assert_eq!((p.date.as_str(), p.amount), ("2027-01-31", -1_000));
    }

    #[test]
    fn hostile_files() {
        assert!(parse(&"a".repeat(MAX_BYTES + 1), &mapping()).is_err());
        assert!(parse("a,b\0,1\n", &mapping()).is_err());
        assert!(parse(&format!("h\n{}\n", "x".repeat(MAX_FIELD + 1)), &mapping()).is_err());
        assert!(parse(&format!("h\n{}\n", ",".repeat(MAX_COLUMNS)), &mapping()).is_err());
        assert!(parse(&"a,b,1\n".repeat(MAX_ROWS + 1), &mapping()).is_err());
        assert_eq!(
            clean("=HYPERLINK(\"x\")\t\u{7}now"),
            "'=HYPERLINK(\"x\") now"
        );
        assert_eq!(clean("@SUM(1)"), "'@SUM(1)");
        assert_eq!(clean("-REFUND"), "-REFUND");
    }
}
