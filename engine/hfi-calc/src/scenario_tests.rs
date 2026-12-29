//! Scenarios leave the records and the current path alone, do not count a
//! replaced item twice, and repeat exactly.

use super::*;
use crate::model::{Filing, Person};
use crate::wealth::{Assumptions, Invested};

fn household() -> Household {
    let job = |id: &str, gross, supplemental| Job {
        id: id.into(),
        person_id: "p".into(),
        employer: id.into(),
        first_pay_date: "2027-01-08".into(),
        gross_per_pay: gross,
        supplemental,
        ..Job::default()
    };
    let mut data = Household {
        people: vec![Person {
            id: "p".into(),
            name: "Alex".into(),
            birth_year: 1990,
            ..Person::default()
        }],
        jobs: vec![job("main", 300_000, false), job("side", 50_000, true)],
        ..Household::default()
    };
    data.preferences.filing = Filing::Single;
    data
}

fn with_base<T>(run: impl FnOnce(&Base<'_>) -> T) -> T {
    let data = household();
    let before = format!("{data:?}");
    let debts = [Debt {
        name: "Card".into(),
        owed: 500_000,
        terms: DebtTerms {
            apr_bp: 2_000,
            minimum: 15_000,
            due_day: 1,
            ..DebtTerms::default()
        },
        starts: 0,
    }];
    let spend = BTreeMap::from([("dining".to_string(), 40_000)]);
    let one_off = [("roof".to_string(), "2027-03-10".to_string(), 600_000)];
    let items = BTreeMap::from([("lease".to_string(), 30_000)]);
    let out = run(&Base {
        household: &data,
        today: Date::parse("2027-01-10").expect("date"),
        debts: &debts,
        unknown_debts: &[],
        goals: &[],
        extra: 100_000,
        strategy: Strategy::Avalanche,
        savings_share_bp: 3_000,
        quick_win_limit: 100_000,
        opening: 200_000,
        baseline: 500_000,
        spending: 350_000,
        minimums: 15_000,
        tax_alone: 0,
        goal_need: 0,
        supplemental_share_bp: 8_000,
        category_spend: &spend,
        one_off: &one_off,
        set_aside_paid: &[],
        monthly_items: &items,
        invested: Invested::default(),
        assumptions: Assumptions::default(),
        net_worth: 0,
    });
    assert_eq!(format!("{data:?}"), before);
    out
}

fn compare_with(scenarios: &[Scenario]) -> Vec<ScenarioResult> {
    with_base(|base| compare(base, scenarios))
}

fn scenario(name: &str, change: Change) -> Scenario {
    Scenario {
        id: name.into(),
        name: name.into(),
        changes: vec![change],
        ..Scenario::default()
    }
}

fn change(kind: Kind, date: &str, amount: i64) -> Change {
    Change {
        kind,
        date: date.into(),
        amount,
        ..Change::default()
    }
}

fn position(r: &ScenarioResult, months: i64) -> i64 {
    r.horizons
        .iter()
        .find(|h| h.months == months)
        .expect("horizon")
        .net_worth
}

#[test]
fn the_current_path_is_unchanged_and_runs_repeat() {
    let alone = compare_with(&[]);
    let quit = scenario(
        "Leave the side job",
        Change {
            job_id: "side".into(),
            ..change(Kind::EndJob, "2027-06-01", 0)
        },
    );
    let both = compare_with(std::slice::from_ref(&quit));
    assert_eq!(alone[0], both[0]);
    assert_eq!(both, compare_with(&[quit]));
    assert!(position(&both[1], 24) < position(&both[0], 24));
    // Before the job ends nothing differs.
    assert_eq!(position(&both[1], 3), position(&both[0], 3));
    assert!(both[1].tax_years[0].tax < both[0].tax_years[0].tax);
}

#[test]
fn a_replaced_item_is_not_counted_twice() {
    let added = change(Kind::OneTime, "2027-03-10", 600_000);
    let replacing = Change {
        replaces: "roof".into(),
        ..added.clone()
    };
    let out = compare_with(&[scenario("add", added), scenario("replace", replacing)]);
    // The roof is already planned: replacing it changes nothing.
    assert_eq!(position(&out[2], 12), position(&out[0], 12));
    assert!(position(&out[1], 12) < position(&out[0], 12));
    // A new car lease in place of the old one costs only the difference.
    let lease = Change {
        replaces: "lease".into(),
        ..change(Kind::Recurring, "2027-02-01", 30_000)
    };
    let out = compare_with(&[scenario("same", lease)]);
    assert_eq!(
        out[1].horizons[3].spare_per_month,
        out[0].horizons[3].spare_per_month
    );
}

#[test]
fn each_kind_of_change_moves_the_position_the_expected_way() {
    let cases = [
        (change(Kind::Recurring, "2027-02-01", 50_000), false),
        (change(Kind::Tax, "2027-02-01", 240_000), false),
        (
            Change {
                category_id: "dining".into(),
                ..change(Kind::SpendingTarget, "2027-02-01", 10_000)
            },
            true,
        ),
        (
            Change {
                rate_bp: 700,
                loan_months: 48,
                down_payment: 200_000,
                ..change(Kind::Financed, "2027-04-01", 3_000_000)
            },
            false,
        ),
        (
            Change {
                job_id: "main".into(),
                ..change(Kind::PayChange, "2027-02-01", 340_000)
            },
            true,
        ),
    ];
    for (c, better) in cases {
        let kind = c.kind;
        let out = compare_with(&[scenario("s", c)]);
        assert_eq!(
            position(&out[1], 36) > position(&out[0], 36),
            better,
            "{kind:?}"
        );
    }
    // A cost beyond savings shows as a shortfall, not as money from nowhere.
    let out = compare_with(&[scenario(
        "big",
        change(Kind::OneTime, "2027-02-01", 5_000_000),
    )]);
    assert_eq!(out[1].first_shortfall.as_deref(), Some("2027-02"));
    assert_eq!(payment(120_000, 0, 12), 10_000);
}

#[test]
fn a_job_left_mid_year_is_taxed_for_the_part_worked() {
    let leave = |date: &str| {
        scenario(
            date,
            Change {
                job_id: "side".into(),
                ..change(Kind::EndJob, date, 0)
            },
        )
    };
    let out = compare_with(&[leave("2027-07-01"), leave("2027-02-01")]);
    let tax = |r: usize, y: usize| out[r].tax_years[y].tax;
    assert!(tax(1, 0) < tax(0, 0) && tax(2, 0) < tax(1, 0));
    // From the next year both have no side job at all.
    assert_eq!(tax(1, 1), tax(2, 1));
    // A raise from July is taxed for half a year, then a whole one.
    let raise = Change {
        job_id: "main".into(),
        ..change(Kind::PayChange, "2027-07-01", 400_000)
    };
    let out = compare_with(&[scenario("raise", raise)]);
    let first = out[1].tax_years[0].tax - out[0].tax_years[0].tax;
    let second = out[1].tax_years[1].tax - out[0].tax_years[1].tax;
    assert!(first > 0 && second > first * 3 / 2);
}

#[test]
fn the_twelve_month_outlook_leaves_the_supplemental_job() {
    let look = with_base(outlook);
    assert_eq!((look.months, look.jobs_left), (12, 1));
    // 5,000 baseline covers 3,500 spending and 150 of payments every month.
    assert_eq!(look.covered, 12);
}

#[test]
fn a_purchase_that_adds_an_asset_and_investing_do_not_count_money_twice() {
    let house = |asset: &str| {
        scenario(
            "buy",
            Change {
                asset: asset.into(),
                loan_months: 60,
                down_payment: 100_000,
                ..change(Kind::Financed, "2027-02-01", 1_000_000)
            },
        )
    };
    let invest = scenario("invest", change(Kind::Invest, "2027-02-01", 20_000));
    let out = compare_with(&[house(""), house("other"), invest]);
    assert!(position(&out[1], 3) < position(&out[0], 3));
    // The thing bought is worth its price; the loan and cash paid offset it,
    // less the extra card interest while the new payment takes spare money.
    assert_eq!(position(&out[2], 3) - position(&out[1], 3), 1_000_000);
    let cost = position(&out[0], 3) - position(&out[2], 3);
    assert!((0..10_000).contains(&cost), "{cost}");
    // Moving money into brokerage changes where it is, not how much: the only
    // difference is the card interest for paying the card more slowly.
    let interest = |r: usize| out[r].horizons[2].interest;
    assert_eq!(
        position(&out[0], 12) - position(&out[3], 12),
        interest(3) - interest(0)
    );
    assert!(out[3].horizons[2].brokerage > 0);
}

#[test]
fn a_new_loans_payment_is_no_longer_free_to_direct() {
    let loan = Change {
        loan_months: 12,
        ..change(Kind::Financed, "2027-02-01", 1_200_000)
    };
    let out = compare_with(&[scenario("loan", loan)]);
    let spare = |r: usize, months: i64| {
        out[r]
            .horizons
            .iter()
            .find(|h| h.months == months)
            .expect("horizon")
            .spare_per_month
    };
    // 1,200,000 at no interest over 12 months.
    assert_eq!(spare(0, 6) - spare(1, 6), 100_000);
    // Once repaid it is free again.
    assert_eq!(spare(0, 24), spare(1, 24));
}
