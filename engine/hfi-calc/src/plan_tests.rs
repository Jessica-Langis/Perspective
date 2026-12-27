#![allow(clippy::unwrap_used)]
//! Golden examples G08, G09 and G12, deadlines and excluded debts.

use super::*;

fn debt(name: &str, owed: i64, apr_bp: i64, minimum: i64) -> Debt {
    Debt {
        name: name.into(),
        owed,
        terms: DebtTerms {
            apr_bp,
            minimum,
            due_day: 1,
            ..DebtTerms::default()
        },
        starts: 0,
    }
}

fn golden() -> Vec<Debt> {
    vec![
        debt("card", 300_000, 2_400, 9_000),
        debt("loan", 120_000, 800, 4_000),
    ]
}

fn run(debts: &[Debt], goals: &[Bucket], extra: i64, strategy: Strategy, share: i64) -> Outcome {
    simulate(&Run {
        debts,
        goals,
        extra,
        first_month_less: 0,
        strategy,
        savings_share_bp: share,
        quick_win_limit: 150_000,
        rollover: true,
        today: Date::parse("2026-12-24").expect("date"),
        flows: &[],
        opening: 0,
        draw_savings: false,
    })
}

#[test]
fn g08_and_g09() {
    // 530 a month: 130 required and 400 spare.
    let a = run(&golden(), &[], 40_000, Strategy::Avalanche, 0);
    assert_eq!((a.months, a.interest), (Some(9), 29_157));
    let s = run(&golden(), &[], 40_000, Strategy::Snowball, 0);
    assert_eq!((s.months, s.interest), (Some(9), 38_391));
    // The loan is under the quick-win limit, so hybrid starts there too.
    assert_eq!(
        run(&golden(), &[], 40_000, Strategy::Hybrid, 0).interest,
        38_391
    );
    assert_eq!(a.debt_free.as_deref(), Some("2027-09"));
}

#[test]
fn g12_shortfall_names_what_binds() {
    let f = feasibility(200_000, 0, 150_000, 70_000, 30_000);
    assert_eq!(f.shortfall, 50_000);
    assert_eq!(
        f.binding,
        ["required payments", "tax funding", "cash floor"]
    );
    assert_eq!(f.surplus, 0);
    assert_eq!(feasibility(500_000, 100_000, 150_000, 0, 0).shortfall, 0);
}

#[test]
fn a_deferred_interest_deadline_is_met_first() {
    let mut debts = golden();
    debts.push(debt("store", 60_000, 2_999, 2_000));
    debts[2].terms.promo_ends = "2027-06-30".into();
    debts[2].terms.deferred_interest = true;
    let out = run(&debts, &[], 40_000, Strategy::Avalanche, 0);
    let store = &out.payoffs[2];
    assert!(store.months.is_some_and(|m| m <= 6), "{store:?}");
    assert_eq!(store.interest, 0);
    assert!(out.missed_deadlines.is_empty());
    // With nothing spare the deadline is missed and the interest is charged.
    let none = run(&debts, &[], 0, Strategy::Avalanche, 0);
    assert!(!none.missed_deadlines.is_empty());
    assert!(none.payoffs[2].interest > 0);
}

#[test]
fn an_excluded_debt_is_paid_as_required_and_stays_in_the_totals() {
    let mut debts = golden();
    let all = run(&debts, &[], 40_000, Strategy::Avalanche, 0);
    debts[0].terms.excluded = true;
    let out = run(&debts, &[], 40_000, Strategy::Avalanche, 0);
    assert_eq!(out.points[0].debt, 420_000);
    assert!(out.interest > all.interest);
    assert!(out.payoffs[0].excluded);
    assert!(out.payoffs[0].months > out.payoffs[1].months);
    assert_eq!(
        out.interest,
        out.payoffs.iter().map(|p| p.interest).sum::<i64>()
    );
}

#[test]
fn savings_and_debt_move_together() {
    let goal = Bucket {
        name: "Emergency".into(),
        kind: "emergency".into(),
        target: 100_000,
        allocated: 10_000,
        ..Bucket::default()
    };
    let out = run(
        &golden(),
        std::slice::from_ref(&goal),
        40_000,
        Strategy::Avalanche,
        2_500,
    );
    assert_eq!(out.points[1].savings, 20_000);
    assert!(out.points[1].debt < 420_000);
    assert_eq!(out.goals[0].months, Some(9));
    let dated = Bucket {
        target_date: "2027-03-01".into(),
        ..goal
    };
    let slow = run(&golden(), &[dated], 0, Strategy::Avalanche, 5_000);
    assert_eq!(slow.goals[0].required_per_month, Some(30_000));
    assert!(!slow.goals[0].on_course);
}

/// Protected money is never drawn to cover a shortfall; other funds are.
#[test]
fn a_shortfall_never_spends_a_protected_reserve() {
    let fund = |id: &str, kind: &str| Bucket {
        id: id.into(),
        kind: kind.into(),
        target: 100_000,
        allocated: 100_000,
        ..Bucket::default()
    };
    let goals = [fund("kept", "protected"), fund("trip", "sinking")];
    let out = simulate(&Run {
        debts: &[],
        goals: &goals,
        extra: -50_000,
        first_month_less: 0,
        strategy: Strategy::Avalanche,
        savings_share_bp: 0,
        quick_win_limit: 0,
        rollover: true,
        today: Date::parse("2027-01-10").unwrap(),
        flows: &[0; 12],
        opening: 0,
        draw_savings: true,
    });
    let last = out.points.last().unwrap();
    assert_eq!(last.savings, 100_000);
    assert_eq!(last.short, 500_000);
}

fn day(text: &str) -> Date {
    Date::parse(text).unwrap()
}

#[test]
fn a_rate_follows_its_dated_changes_and_assumption() {
    let mut terms = DebtTerms {
        apr_bp: 600,
        minimum: 10_000,
        due_day: 1,
        rate_changes: vec![RateChange {
            from: "2027-07-01".into(),
            apr_bp: 900,
        }],
        ..DebtTerms::default()
    };
    let today = day("2026-12-24");
    assert_eq!(terms.rate_on(day("2027-06-30"), today), 600);
    assert_eq!(terms.rate_on(day("2027-07-01"), today), 900);
    assert_eq!(terms.rate_on(day("2035-01-01"), today), 900);
    // A point a year after the last dated change, up to the ceiling.
    terms.yearly_change_bp = 100;
    terms.rate_cap_bp = 1_050;
    assert_eq!(terms.rate_on(day("2028-06-01"), today), 900);
    assert_eq!(terms.rate_on(day("2028-07-01"), today), 1_000);
    assert_eq!(terms.rate_on(day("2035-01-01"), today), 1_050);
    terms.yearly_change_bp = -500;
    assert_eq!(terms.rate_on(day("2035-01-01"), today), 0);
    assert!(terms.validate().is_ok());
    terms.rate_changes.push(terms.rate_changes[0].clone());
    assert!(terms.validate().is_err());
}

#[test]
fn a_rising_rate_costs_more_and_changes_the_order() {
    let level = run(&golden(), &[], 40_000, Strategy::Avalanche, 0);
    let mut debts = golden();
    debts[1].terms.rate_changes = vec![RateChange {
        from: "2027-01-01".into(),
        apr_bp: 3_000,
    }];
    let changed = run(&debts, &[], 40_000, Strategy::Avalanche, 0);
    assert!(changed.interest > level.interest);
    // The loan now charges more than the card, so it is cleared first.
    assert!(changed.payoffs[1].months < level.payoffs[1].months);
}

#[test]
fn a_rate_far_above_the_payment_stays_within_bounds() {
    let mut debts = vec![debt("runaway", 100_000_000_000, 100_000, 100)];
    debts[0].terms.yearly_change_bp = 2_000;
    let out = run(&debts, &[], 0, Strategy::Avalanche, 0);
    assert_eq!(out.months, None);
    assert!(out.interest > 0);
}
