//! Bank "OFX" and "QFX" downloads, turned into the CSV the importer already
//! reads, so every check and duplicate rule applies to them too. The bank's
//! transaction id is kept, which makes repeat downloads safe.

use crate::import::{clean, MAX_BYTES, MAX_ROWS};

/// The columns of the CSV produced, in order.
pub const HEADING: &str = "Date,Description,Amount,Memo,Transaction ID";

pub fn looks_like(text: &str) -> bool {
    let start: String = text.chars().take(2_000).collect::<String>().to_uppercase();
    start.contains("OFXHEADER") || start.contains("<OFX>")
}

/// The value after `<TAG>`, up to the next tag or line end. Works with both the
/// older unclosed form and the XML form.
fn value<'a>(block: &'a str, upper: &str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let from = upper.find(&open)? + open.len();
    let rest = block.get(from..)?;
    let end = rest.find(['<', '\r', '\n']).unwrap_or(rest.len());
    let found = rest[..end].trim();
    (!found.is_empty()).then_some(found)
}

fn unescape(text: &str) -> String {
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

fn quoted(text: &str) -> String {
    format!("\"{}\"", clean(&unescape(text)).replace('"', "\"\""))
}

pub fn to_csv(text: &str) -> Result<String, &'static str> {
    if text.len() > MAX_BYTES {
        return Err("The file is larger than 5 MB");
    }
    // Only ASCII is upper-cased, so positions match the original.
    let upper = text.to_ascii_uppercase();
    let mut out = String::from(HEADING);
    out.push('\n');
    let mut rows = 0;
    let mut at = 0;
    while let Some(found) = upper[at..].find("<STMTTRN>") {
        let from = at + found + "<STMTTRN>".len();
        let to = upper[from..]
            .find("</STMTTRN>")
            .or_else(|| upper[from..].find("<STMTTRN>"))
            .map_or(upper.len(), |n| from + n);
        let (block, shout) = (&text[from..to], &upper[from..to]);
        at = to;
        rows += 1;
        if rows > MAX_ROWS {
            return Err("The file has more than 20,000 rows; split it");
        }
        let posted = value(block, shout, "DTPOSTED").unwrap_or("");
        // A date that cannot be read is left for the importer to reject.
        let date = match (posted.get(0..4), posted.get(4..6), posted.get(6..8)) {
            (Some(y), Some(m), Some(d)) => format!("{y}-{m}-{d}"),
            _ => posted.to_string(),
        };
        let name = value(block, shout, "NAME");
        let memo = value(block, shout, "MEMO");
        out.push_str(
            &[
                quoted(&date),
                quoted(name.or(memo).unwrap_or("")),
                quoted(value(block, shout, "TRNAMT").unwrap_or("")),
                quoted(if name.is_some() {
                    memo.unwrap_or("")
                } else {
                    ""
                }),
                quoted(value(block, shout, "FITID").unwrap_or("")),
            ]
            .join(","),
        );
        out.push('\n');
    }
    if rows == 0 {
        return Err("No transactions were found in this bank file");
    }
    Ok(out)
}

/// What tells one bank file from another: the account's last four digits in a
/// bank file, or the heading line of a CSV.
pub fn source_key(text: &str) -> Option<String> {
    if looks_like(text) {
        let upper = text.to_ascii_uppercase();
        let id = value(text, &upper, "ACCTID")?;
        let last: Vec<char> = id.chars().rev().take(4).collect();
        return Some(format!(
            "ofx:{}",
            last.into_iter().rev().collect::<String>()
        ));
    }
    let heading = text.lines().next()?.trim().trim_start_matches('\u{feff}');
    // A file without headings cannot be told apart from another.
    heading
        .to_ascii_lowercase()
        .contains("date")
        .then(|| format!("csv:{}", heading.chars().take(300).collect::<String>()))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn both_forms_of_bank_file_become_rows_with_their_ids() {
        let old = "OFXHEADER:100\n<OFX><BANKTRANLIST>\n<STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>20270105120000[-5:EST]\n<TRNAMT>-12.50\n<FITID>A1\n<NAME>Synthetic &amp; Co\n<MEMO>card 1\n</STMTTRN>\n";
        let new = "<?xml version=\"1.0\"?><OFX><STMTTRN><DTPOSTED>20270106</DTPOSTED><TRNAMT>100.00</TRNAMT><FITID>A2</FITID><MEMO>=HYPERLINK(1)</MEMO></STMTTRN></OFX>";
        assert!(looks_like(old) && looks_like(new) && !looks_like("Date,Amount"));
        assert_eq!(
            to_csv(old).unwrap().lines().nth(1).unwrap(),
            "\"2027-01-05\",\"Synthetic & Co\",\"-12.50\",\"card 1\",\"A1\""
        );
        // Text a spreadsheet would run is defused like any other import.
        assert!(to_csv(new).unwrap().contains("\"'=HYPERLINK(1)\""));
        assert!(to_csv("<OFX></OFX>").is_err());
    }
}
