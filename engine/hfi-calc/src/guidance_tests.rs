//! Each alert shows its figures and tradeoff; modes differ; no score.

use super::*;

fn facts() -> Facts {
    Facts {
        baseline: Some(800_000),
        spending: 500_000,
        spending_known: true,
        tax_known: true,
        terms_known: true,
        minimums: 100_000,
        tax_funding: 20_000,
        tax_funding_alone: 50_000,
        surplus: 180_000,
        liquid: 900_000,
        safe_to_spend: 100_000,
        tax_balance: Some(300_000),
        tax_reserve: 100_000,
        limits_over: vec![("401(k) deferrals".into(), 150_000)],
        limits_checked: 3,
        goals: vec![Goal {
            name: "Roof".into(),
            allocated: 100_000,
            target: 1_300_000,
            required_per_month: Some(100_000),
            on_course: false,
        }],
        strategy_interest: vec![("Snowball".into(), 90_000), ("Avalanche".into(), 60_000)],
        opportunities: vec![(
            "Unused subscription".into(),
            2_000,
            "Charged monthly.".into(),
        )],
        supplemental: Some((200_000, 120_000, 30_000)),
        net_worth: 1_000_000,
        months_to_year_end: 12,
        year_end: "2027-12-31".into(),
        ..Facts::default()
    }
}

fn run(mode: Mode) -> Guidance {
    guidance(
        &facts(),
        &GuidanceSettings {
            mode,
            liquidity_months: 3,
        },
    )
}

#[test]
fn every_alert_shows_inputs_and_tradeoffs_in_rank_order() {
    let out = run(Mode::Advisory);
    assert!(out
        .recommendations
        .iter()
        .all(|r| { !r.rationale.is_empty() && !r.data.is_empty() && r.tradeoff.is_some() }));
    let ids: Vec<&str> = out.recommendations.iter().map(|r| r.id.as_str()).collect();
    // Tier 1 by amount, then protection, then improvements by amount.
    assert_eq!(
        ids,
        [
            "tax-unfunded",
            "limit-401(k) deferrals",
            "buffer",
            "goal-Roof",
            "strategy",
            "spend-Unused subscription"
        ]
    );
    assert_eq!(out.recommendations[0].impact, Some(200_000));
    assert_eq!(out.recommendations[2].impact, Some(900_000));
}

#[test]
fn modes_differ() {
    let info = run(Mode::Informational);
    assert!(info
        .recommendations
        .iter()
        .all(|r| r.action.is_none() && r.tradeoff.is_none()));
    let optimise = run(Mode::Optimization);
    assert_eq!(
        optimise.recommendations.len(),
        info.recommendations.len() + 1
    );
    assert!(optimise
        .recommendations
        .iter()
        .any(|r| r.id == "allocation"));
}

#[test]
fn dimensions_show_their_calculation() {
    let out = run(Mode::Advisory);
    assert!(out
        .dimensions
        .iter()
        .all(|d| !d.formula.is_empty() && !d.inputs.is_empty()));
    let get = |id: &str| {
        out.dimensions
            .iter()
            .find(|d| d.id == id)
            .expect("dimension")
    };
    assert_eq!(get("lifestyle").value, "$2,000.00 a month to spare");
    assert_eq!(get("liquidity").value, "1.5 months of outflow held");
    // 8,000 − 5,000 − 1,000 − 500 − 1,000 leaves 500 to spare.
    assert_eq!(get("independence").status, "ok");
    assert_eq!(get("supplemental").value, "60.0% of gross");
    // 10,000 + 12 × (8,000 − 5,000), supplemental not counted here.
    assert_eq!(get("yearEnd").value, "net worth $46,000.00 at 2027-12-31");
    assert_eq!(independence_requirement(&facts()), (750_000, 100_000));
}

fn independence(f: &Facts) -> (String, &'static str) {
    let out = guidance(f, &GuidanceSettings::default());
    let d = out
        .dimensions
        .into_iter()
        .find(|d| d.id == "independence")
        .expect("dimension");
    (d.value, d.status)
}

#[test]
fn baseline_is_not_said_to_cover_what_is_not_known() {
    for unset in [
        (|f: &mut Facts| f.spending_known = false) as fn(&mut Facts),
        |f| f.tax_known = false,
        |f| f.terms_known = false,
    ] {
        let mut f = facts();
        unset(&mut f);
        assert_eq!(independence(&f), ("Unknown".into(), "unknown"));
        // A shortfall already certain without the missing figure still shows.
        f.baseline = Some(700_000);
        assert_eq!(
            independence(&f),
            ("Short at least $500.00 a month".into(), "watch")
        );
    }
}

#[test]
fn what_baseline_pay_must_cover_falls_as_payments_and_goals_end() {
    let mut f = facts();
    f.month_now = 2027 * 12 + 10; // November 2027
    f.payments = vec![(60_000, Some(2)), (40_000, None)];
    f.goal_saving = vec![(100_000, Some(3))];
    let path = independence_path(&f);
    // The first month is the requirement the dashboard shows.
    assert_eq!(path[0].needed, independence_requirement(&f).0);
    let at = |i: usize| (path[i].month.as_str(), path[i].needed);
    assert_eq!(at(1), ("2027-12", 750_000));
    assert_eq!(at(2), ("2028-01", 690_000));
    assert_eq!(at(3), ("2028-02", 590_000));
    // A payment that never ends stays.
    assert_eq!(path.last().expect("months").needed, 590_000);
    f.spending_known = false;
    assert!(independence_path(&f).is_empty());
}

#[test]
fn dated_goals_and_tax_count_against_baseline_pay() {
    // 7,000 covers 5,000 spending and 1,000 payments, not 500 tax and 1,000 goals.
    let mut f = facts();
    f.baseline = Some(700_000);
    assert_eq!(independence(&f), ("Short $500.00 a month".into(), "watch"));
}

#[test]
fn unknown_income_is_not_reported_as_a_shortfall() {
    let mut f = facts();
    f.baseline = None;
    f.shortfall = 30_000;
    let out = guidance(&f, &GuidanceSettings::default());
    assert!(out
        .recommendations
        .iter()
        .all(|r| r.id != "monthly-shortfall"));
}

#[test]
fn an_alert_returns_when_it_gets_materially_worse() {
    let today = Date::parse("2027-02-10").expect("date");
    let alert = |tier: u8, title: &str, impact: i64| Recommendation {
        id: "a".into(),
        tier,
        title: title.into(),
        action: None,
        tradeoff: None,
        rationale: String::new(),
        impact: Some(impact),
        impact_basis: "",
        data: Vec::new(),
        page: "Dashboard",
    };
    let shown = |state: &AlertState, now: Recommendation| {
        let mut all = Guidance {
            recommendations: vec![now],
            ..Guidance::default()
        };
        all.set_aside(std::slice::from_ref(state), today);
        all.recommendations.len() == 1
    };
    let mut state = AlertState {
        id: "a".into(),
        until: String::new(),
        tier: 2,
        title: "Short".into(),
        impact: Some(100_000),
    };
    assert!(!shown(&state, alert(2, "Short", 100_000)));
    assert!(!shown(&state, alert(2, "Short", 109_999)));
    assert!(shown(&state, alert(2, "Short", 110_000)));
    assert!(shown(&state, alert(2, "Short by June", 100_000)));
    assert!(shown(&state, alert(1, "Short", 100_000)));
    // Dismissed earlier, now a cost ahead: it comes back.
    state.tier = 1;
    assert!(shown(&state, alert(1, "Short", 100_000)));
    state.until = "2027-02-17".into();
    assert!(!shown(&state, alert(1, "Short", 100_000)));
    state.until = "2027-02-10".into();
    assert!(shown(&state, alert(1, "Short", 100_000)));
}
