//! Three years of made-up spending with known things planted in it.

use super::*;

pub fn categories() -> Vec<Category> {
    [
        ("groceries", "essential"),
        ("heating", "essential"),
        ("dining", "discretionary"),
        ("gifts", "discretionary"),
        ("fun", "discretionary"),
    ]
    .iter()
    .map(|(id, necessity)| Category {
        id: (*id).into(),
        name: (*id).into(),
        income: false,
        necessity: (*necessity).into(),
    })
    .collect()
}

/// Small repeatable wobble, so nothing is suspiciously exact.
fn wobble(seed: i64) -> i64 {
    (seed * 7919 % 601) - 300
}

/// 2024-01 to 2026-12. Planted: heating high every January and February; gifts
/// high every December; dining up by half through 2026; a streaming price rise
/// in July 2026; one huge grocery bill in November 2026.
pub fn history(from_year: i64) -> Vec<Entry> {
    let mut out: Vec<Entry> = Vec::new();
    let mut add = |date: String, what: &str, category: &str, amount: i64| {
        out.push(Entry {
            txn_id: format!("t{:05}", out.len()),
            date,
            description: what.into(),
            account: "Checking".into(),
            category_id: category.into(),
            amount,
        });
    };
    for year in from_year..=2026 {
        for month in 1..=12i64 {
            let seed = year * 12 + month;
            let day = |d: i64| format!("{year}-{month:02}-{d:02}");
            for (i, d) in [3, 10, 17, 24].iter().enumerate() {
                add(
                    day(*d),
                    "Synthetic Market",
                    "groceries",
                    11_000 + wobble(seed * 4 + i as i64),
                );
            }
            let winter = if month <= 2 { 22_000 } else { 8_000 };
            add(
                day(5),
                "Synthetic Gas Utility",
                "heating",
                winter + wobble(seed * 3),
            );
            let price = if (year, month) >= (2026, 7) {
                1_899
            } else {
                1_499
            };
            add(day(12), "Synthetic Streaming", "fun", price);
            add(day(1), "Synthetic Gym", "fun", 4_000);
            let meal = if year == 2026 { 6_000 } else { 4_000 };
            for (i, d) in [6, 13, 20, 27].iter().enumerate() {
                add(
                    day(*d),
                    "Synthetic Bistro",
                    "dining",
                    meal + wobble(seed * 5 + i as i64),
                );
            }
            add(
                day(15),
                "Synthetic Gift Shop",
                "gifts",
                if month == 12 { 45_000 } else { 3_000 },
            );
        }
    }
    if from_year <= 2026 {
        add(
            "2026-11-19".into(),
            "Synthetic Warehouse",
            "groceries",
            92_500,
        );
    }
    out
}

fn run(entries: &[Entry], today: &str) -> Insights {
    let categories = categories();
    let targets = BTreeMap::from([("dining".to_string(), 18_000)]);
    // Records of pay and targets begin in July 2026.
    let past: BTreeMap<String, Past> = (7..=12)
        .map(|m| {
            (
                format!("2026-{m:02}"),
                Past {
                    targets: targets.clone(),
                    baseline: Some(600_000),
                },
            )
        })
        .collect();
    analyze(&Inputs {
        entries,
        categories: &categories,
        targets: &targets,
        past: &past,
        today: Date::parse(today).expect("date"),
    })
}

/// AT-03Ba: the planted purchase is found and ordinary variation is not.
#[test]
fn only_the_planted_anomaly_is_reported() {
    let out = run(&history(2024), "2027-01-05");
    let titles: Vec<&str> = out.anomalies.iter().map(|a| a.title.as_str()).collect();
    assert_eq!(titles, ["Synthetic Warehouse on 2026-11-19"]);
    assert_eq!(out.anomalies[0].rows[0].amount, 92_500);
}

/// AT-03Bb.
#[test]
fn seasons_match_what_was_planted_and_need_a_year() {
    let out = run(&history(2024), "2027-01-05");
    let found: BTreeSet<(&str, u32)> = out
        .peaks
        .iter()
        .map(|p| (p.category.as_str(), p.month))
        .collect();
    assert_eq!(
        found,
        BTreeSet::from([("gifts", 12), ("heating", 1), ("heating", 2)])
    );
    assert_eq!(out.months, 36);
    assert_eq!(out.forecast.len(), 12);
    let december = out
        .forecast
        .iter()
        .find(|f| f.month == "2027-12")
        .expect("month");
    let june = out
        .forecast
        .iter()
        .find(|f| f.month == "2027-06")
        .expect("month");
    assert!(december.expected > june.expected + 35_000);
    assert!(december.low <= december.expected && december.expected <= december.high);

    // Eleven months: nothing is claimed.
    let short = run(&history(2026), "2026-12-05");
    assert_eq!(short.months, 11);
    assert!(short.peaks.is_empty() && short.forecast.is_empty());
    assert!(short.season_note.contains("12 months"));
}

/// AT-03Bc.
#[test]
fn creep_and_price_increases_are_found() {
    let out = run(&history(2024), "2027-01-05");
    let creeping: Vec<&str> = out.creep.iter().map(|c| c.category.as_str()).collect();
    assert_eq!(creeping, ["dining"]);
    assert!((4_500..=5_500).contains(&out.creep[0].change_bp));
    assert_eq!(out.creep[0].confidence, "moderate");

    assert_eq!(out.increases.len(), 1);
    let rise = &out.increases[0];
    assert_eq!(
        (rise.name.as_str(), rise.old, rise.new, rise.since.as_str()),
        ("synthetic streaming", 1_499, 1_899, "2026-07-12")
    );
    assert_eq!(rise.extra_per_year, 4_800);

    let bistro = out
        .merchants
        .iter()
        .find(|m| m.name == "synthetic bistro")
        .expect("merchant");
    assert_eq!(
        (bistro.purchases, bistro.previous_purchases),
        (48, Some(48))
    );
    assert!(bistro.total > bistro.previous_total.expect("earlier"));

    assert_eq!(out.comparisons.len(), 12);
    assert!(out.comparisons[11].of_baseline_bp.is_some());
    // Before anything was recorded there is nothing to compare with.
    assert_eq!(out.comparisons[0].of_baseline_bp, None);
    assert_eq!(out.comparisons[0].over_targets, None);
    assert!(out.comparisons[11].over_targets.expect("target") > 0);
}

/// AT-03Bd.
#[test]
fn opportunities_are_ranked_show_their_rows_and_never_overlap() {
    let entries = history(2024);
    let out = run(&entries, "2027-01-05");
    assert!(out.opportunities.len() >= 3);
    assert!(out
        .opportunities
        .windows(2)
        .all(|w| w[0].annual >= w[1].annual));
    let mut seen = HashSet::new();
    for o in &out.opportunities {
        assert_eq!(o.annual, o.monthly * 12);
        assert!(!o.rows.is_empty() && !o.how.is_empty(), "{}", o.title);
        for row in &o.rows {
            assert!(
                seen.insert(row.txn_id.clone()),
                "{} counted twice",
                row.description
            );
        }
    }
    assert_eq!(
        out.savings_monthly,
        out.opportunities
            .iter()
            .filter(|o| o.ask.is_none())
            .map(|o| o.monthly)
            .sum::<i64>()
    );
    let titles: Vec<&str> = out.opportunities.iter().map(|o| o.title.as_str()).collect();
    assert!(titles.contains(&"Ask for the old price, or switch: synthetic streaming"));
    assert!(titles.contains(&"Still using it: synthetic gym?"));
    assert!(titles.contains(&"Go one time in four less often: synthetic bistro"));
    // Essentials are never proposed for cutting.
    assert!(!titles
        .iter()
        .any(|t| t.contains("market") || t.contains("gas")));
}

#[test]
fn short_history_says_so_and_claims_nothing() {
    let entries: Vec<Entry> = history(2026)
        .into_iter()
        .filter(|e| e.date.as_str() < "2026-03")
        .collect();
    let out = run(&entries, "2026-03-04");
    assert_eq!(out.months, 2);
    assert!(out.history_note.contains("too little"));
    assert!(out.anomalies.is_empty() && out.creep.is_empty() && out.opportunities.is_empty());
    assert!(out.creep_note.contains("15 months"));
    assert_eq!(run(&[], "2027-01-01").months, 0);
}

/// A month with no records is left out, not treated as nothing spent.
#[test]
fn gaps_are_reported() {
    let entries: Vec<Entry> = history(2024)
        .into_iter()
        .filter(|e| !e.date.starts_with("2025-06"))
        .collect();
    let out = run(&entries, "2027-01-05");
    assert_eq!(out.months, 35);
    assert!(out.notes.iter().any(|n| n.starts_with("1 month(s)")));
}

/// Regular shopping for differing amounts is not a subscription.
#[test]
fn varying_retail_is_not_offered_as_a_cancellation() {
    let mut entries = history(2024);
    let amounts = [21_400, 9_800, 24_099, 7_250, 18_800, 12_300];
    for (i, month) in (7..=12).enumerate() {
        for (what, amount) in [
            ("Synthetic Goods Store", amounts[i]),
            // Within 2% each time, as a foreign subscription would be.
            ("Synthetic Cloud", 1_000 + i as i64 % 2 * 10),
        ] {
            entries.push(Entry {
                txn_id: format!("{what}{month}"),
                date: format!("2026-{month:02}-14"),
                description: what.into(),
                account: "Checking".into(),
                category_id: "fun".into(),
                amount,
            });
        }
    }
    let out = run(&entries, "2027-01-05");
    let titles: Vec<&str> = out.opportunities.iter().map(|o| o.title.as_str()).collect();
    assert!(
        !titles.iter().any(|t| t.contains("goods store")),
        "{titles:?}"
    );
    assert!(
        titles.contains(&"Still using it: synthetic cloud?"),
        "{titles:?}"
    );
    assert!(
        titles.contains(&"Still using it: synthetic gym?"),
        "{titles:?}"
    );
}

/// A repeating charge counts toward savings only once it is said to be unwanted.
#[test]
#[allow(clippy::unwrap_used)]
fn a_charge_is_asked_about_before_it_counts() {
    let entries = history(2024);
    let mut out = run(&entries, "2027-01-05");
    let before = out.savings_monthly;
    let gym = |o: &Opportunity| o.title.contains("synthetic gym");
    let monthly = out.opportunities.iter().find(|o| gym(o)).unwrap().monthly;
    let answer = |keep| std::collections::BTreeMap::from([("synthetic gym".to_string(), keep)]);

    out.answer(&answer(false));
    assert_eq!(out.savings_monthly, before + monthly);
    out.answer(&answer(true));
    assert!(out.opportunities.iter().any(gym), "an ended charge stays");
    let mut kept = run(&entries, "2027-01-05");
    kept.answer(&answer(true));
    assert!(!kept.opportunities.iter().any(gym));
    assert_eq!(kept.savings_monthly, before);
}
