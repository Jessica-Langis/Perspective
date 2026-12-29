//! Schedules, projection and safe-to-spend on synthetic records.

use super::*;
use crate::model::Job;
use crate::{Paycheck, TaxItem};

fn day(text: &str) -> Date {
    Date::parse(text).expect("date")
}

fn schedule(every: Every, first: &str) -> Schedule {
    Schedule {
        id: "s".into(),
        name: "Rent".into(),
        every,
        amount: 100_000,
        first_date: first.into(),
        ..Schedule::default()
    }
}

fn dates(s: &Schedule, from: &str, to: &str) -> Vec<String> {
    occurrences(s, day(from), day(to))
        .into_iter()
        .map(Date::text)
        .collect()
}

#[test]
fn month_end_and_leap_years() {
    assert_eq!(
        dates(
            &schedule(Every::Month, "2028-01-31"),
            "2028-01-01",
            "2028-04-30"
        ),
        ["2028-01-31", "2028-02-29", "2028-03-31", "2028-04-30"]
    );
    assert_eq!(
        dates(
            &schedule(Every::Year, "2028-02-29"),
            "2028-01-01",
            "2032-12-31"
        ),
        [
            "2028-02-29",
            "2029-02-28",
            "2030-02-28",
            "2031-02-28",
            "2032-02-29"
        ]
    );
    let mut twice = schedule(Every::TwiceMonth, "2027-01-15");
    twice.second_day = Some(31);
    assert_eq!(
        dates(&twice, "2027-02-01", "2027-03-20"),
        ["2027-02-15", "2027-02-28", "2027-03-15"]
    );
    assert_eq!(
        dates(
            &schedule(Every::Quarter, "2027-01-10"),
            "2027-03-01",
            "2027-07-31"
        ),
        ["2027-04-10", "2027-07-10"]
    );
}

struct Case {
    household: Household,
    schedules: Vec<Schedule>,
    done: BTreeSet<(String, String)>,
    accounts: Vec<Account>,
    liabilities: Vec<Liability>,
    posted: Vec<Posted>,
    settings: CashSettings,
    floor: i64,
}

/// 3,000 in checking, biweekly pay of 2,000 from 15 January, rent 1,000 on the 1st.
fn case() -> Case {
    let job = Job {
        id: "j".into(),
        employer: "Acme".into(),
        first_pay_date: "2027-01-15".into(),
        ..Job::default()
    };
    Case {
        household: Household {
            jobs: vec![job],
            paychecks: vec![Paycheck {
                job_id: "j".into(),
                pay_date: "2027-01-15".into(),
                gross: 200_000,
                net: Some(200_000),
                ..Paycheck::default()
            }],
            ..Household::default()
        },
        schedules: vec![schedule(Every::Month, "2027-02-01")],
        done: BTreeSet::new(),
        accounts: vec![Account {
            id: "bank".into(),
            name: "Checking".into(),
            balance: 300_000,
        }],
        liabilities: Vec::new(),
        posted: Vec::new(),
        settings: CashSettings {
            horizon_days: 60,
            ..CashSettings::default()
        },
        floor: 50_000,
    }
}

fn run(c: &Case, today: &str) -> Forecast {
    forecast(&Inputs {
        household: &c.household,
        schedules: &c.schedules,
        done: &c.done,
        planned: &[],
        targets: &[],
        accounts: &c.accounts,
        liabilities: &c.liabilities,
        posted: &c.posted,
        spending: &[],
        settings: &c.settings,
        floor: c.floor,
        reserved: 0,
        covered: &BTreeMap::new(),
        today: day(today),
    })
}

#[test]
fn low_balance_date_and_safe_to_spend() {
    let mut c = case();
    c.schedules[0].amount = 320_000;
    c.household.jobs[0].first_pay_date = "2027-02-12".into();
    let out = run(&c, "2027-01-20");
    let planned = &out.scenarios[1];
    assert_eq!(planned.below_zero.as_deref(), Some("2027-02-01"));
    assert_eq!(planned.lowest.balance, -20_000);
    assert_eq!(planned.at_risk[0], "Rent on 2027-02-01");
    // 3,000 less 3,200 of rent before the next pay, less the 500 floor.
    assert_eq!(out.safe.amount, -70_000);
}

#[test]
fn a_paid_or_marked_bill_is_not_taken_again() {
    let mut c = case();
    let out = run(&c, "2027-02-03");
    assert!(out.events.iter().any(|e| e.label == "Rent" && e.overdue));
    c.posted.push(Posted {
        txn_id: "t".into(),
        date: "2027-02-02".into(),
        account_id: "bank".into(),
        amount: -100_000,
        categories: Vec::new(),
        income: false,
    });
    let out = run(&c, "2027-02-03");
    assert!(!out
        .events
        .iter()
        .any(|e| e.due_date == "2027-02-01" && e.kind == "bill"));
    // One entry pays one occurrence, not the next month's as well.
    assert!(out.events.iter().any(|e| e.due_date == "2027-03-01"));
    c.posted.clear();
    c.done.insert(("s".into(), "2027-02-01".into()));
    assert!(!run(&c, "2027-02-03").events.iter().any(|e| e.overdue));
}

#[test]
fn cards_and_tax_are_counted_once() {
    let mut c = case();
    c.schedules.clear();
    c.liabilities.push(Liability {
        id: "card".into(),
        name: "Card".into(),
        owed: 40_000,
        card: true,
        ..Liability::default()
    });
    assert_eq!(run(&c, "2027-01-10").safe.obligations_total, 40_000);
    // A schedule replaces "due now"; it does not add to it.
    c.schedules.push(Schedule {
        kind: ScheduleKind::Payment,
        liability_id: "card".into(),
        amount: 0,
        ..schedule(Every::Month, "2027-01-12")
    });
    let out = run(&c, "2027-01-10");
    assert_eq!(out.safe.obligations_total, 40_000);
    assert_eq!(out.events.iter().filter(|e| e.kind == "payment").count(), 1);

    // 1,000 reserved covers 800 of tax due: 200 stays reserved, not 1,800.
    c.household.preferences.tax_reserve = 100_000;
    c.household.tax_items.push(TaxItem {
        id: "x".into(),
        label: "Estimate".into(),
        due_date: "2027-01-14".into(),
        amount: 80_000,
        paid: 0,
    });
    let out = run(&c, "2027-01-10");
    assert_eq!(out.safe.reserved, 20_000);
    assert_eq!(out.safe.amount, 300_000 - 120_000 - 20_000 - 50_000);
}

#[test]
fn conservative_drops_what_cannot_be_counted_on() {
    let mut c = case();
    c.household.jobs[0].supplemental = true;
    let out = run(&c, "2027-01-20");
    let (planned, careful) = (&out.scenarios[1], &out.scenarios[2]);
    assert!(planned.end_balance > careful.end_balance);
    assert_eq!(careful.end_balance, 100_000);
}

#[test]
fn variable_bills_and_tolerances() {
    let mut c = case();
    c.schedules[0].variable = true;
    c.schedules[0].high_amount = 130_000;
    let out = run(&c, "2027-01-20");
    // Safe-to-spend and the cautious line allow for the high figure.
    assert_eq!(out.safe.obligations_total, 0);
    let (planned, careful) = (&out.scenarios[1], &out.scenarios[2]);
    assert_eq!(
        planned.points[12].balance - careful.points[12].balance,
        30_000
    );
    let entry = |amount, date: &str| Posted {
        txn_id: "t".into(),
        date: date.into(),
        account_id: "bank".into(),
        amount,
        categories: Vec::new(),
        income: false,
    };
    // 1,150 is within 20% of 1,000; 1,300 is not.
    c.posted = vec![entry(-115_000, "2027-02-02")];
    let out = run(&c, "2027-02-03");
    assert_eq!(out.matched[0].paid, 115_000);
    c.posted = vec![entry(-130_000, "2027-02-02")];
    assert!(run(&c, "2027-02-03").matched.is_empty());
    // Once the actual bill is entered, it replaces the estimate.
    c.schedules[0].bills = vec![BillAmount {
        due_date: "2027-02-01".into(),
        amount: 130_000,
    }];
    assert_eq!(run(&c, "2027-02-03").matched.len(), 1);
    // A narrower window leaves an early payment unmatched.
    c.posted = vec![entry(-130_000, "2027-01-29")];
    c.schedules[0].match_days = Some(1);
    assert!(run(&c, "2027-02-03").matched.is_empty());
}

#[test]
fn card_statement_minimum_and_current_balance_are_kept_apart() {
    let mut c = case();
    c.schedules.clear();
    c.liabilities.push(Liability {
        id: "card".into(),
        name: "Card".into(),
        owed: 90_000,
        card: true,
        minimum: 3_500,
        due_day: 28,
        statement: Some(Statement {
            balance: 60_000,
            minimum: 3_500,
            due: "2027-01-12".into(),
        }),
        paid_since: 10_000,
        pay_in_full: true,
    });
    let out = run(&c, "2027-01-10");
    let card = &out.cards[0];
    assert_eq!(
        (
            card.current_balance,
            card.statement_remaining,
            card.minimum_remaining,
            card.unbilled
        ),
        (90_000, 50_000, 0, 40_000)
    );
    // Only the billed part is due before the next pay; the rest a month later.
    assert_eq!(out.safe.obligations_total, 50_000);
    assert!(out
        .events
        .iter()
        .any(|e| e.date == "2027-02-12" && e.amount == -40_000));
    // Paying the minimum only: the minimum, then monthly on the due day.
    c.liabilities[0].pay_in_full = false;
    c.liabilities[0].paid_since = 0;
    let out = run(&c, "2027-01-10");
    assert_eq!(out.safe.obligations_total, 3_500);
    let due: Vec<_> = out
        .events
        .iter()
        .filter(|e| e.kind == "payment")
        .map(|e| e.date.as_str())
        .collect();
    assert_eq!(due, ["2027-01-12", "2027-01-28", "2027-02-28"]);
}

fn spent(id: &str, date: &str, category: &str, amount: i64) -> Spent {
    Spent {
        txn_id: id.into(),
        date: date.into(),
        category_id: category.into(),
        amount,
    }
}

/// Everyday spending a month, from history and from targets.
fn everyday(c: &Case, spending: &[Spent], targets: &[(&str, i64)]) -> (i64, i64) {
    let targets: Vec<Target> = targets
        .iter()
        .map(|(category, amount)| Target {
            category_id: (*category).into(),
            amount: *amount,
            ..Target::default()
        })
        .collect();
    let f = forecast(&Inputs {
        household: &c.household,
        schedules: &c.schedules,
        done: &c.done,
        planned: &[],
        targets: &targets,
        accounts: &c.accounts,
        liabilities: &c.liabilities,
        posted: &c.posted,
        spending,
        settings: &c.settings,
        floor: c.floor,
        reserved: 0,
        covered: &BTreeMap::new(),
        today: day("2027-04-01"),
    });
    (
        f.scenarios[0].everyday_per_month,
        f.scenarios[1].everyday_per_month,
    )
}

/// Three rent payments filed as `rent`, and 900 of other spending in `other`.
fn quarter(rent: &str, other: &str) -> Vec<Spent> {
    vec![
        spent("a", "2027-01-01", rent, 100_000),
        spent("b", "2027-02-01", rent, 100_000),
        spent("c", "2027-03-01", rent, 100_000),
        spent("x", "2027-01-20", other, 30_000),
        spent("y", "2027-02-20", other, 30_000),
        spent("z", "2027-03-20", other, 30_000),
    ]
}

#[test]
fn a_bill_takes_its_own_payments_out_not_its_category() {
    let mut c = case();
    c.schedules[0].category_id = "housing".into();
    // First due next month: the earlier payments are still this bill.
    c.schedules[0].first_date = "2027-05-01".into();
    let (behaved, planned) = everyday(&c, &quarter("housing", "housing"), &[("housing", 140_000)]);
    assert_eq!((behaved, planned), (30_000, 40_000));
}

#[test]
fn a_bill_counts_once_whatever_its_category_or_its_history() {
    for (bill, history) in [
        ("", "housing"),
        ("housing", "uncategorized"),
        ("utilities", "housing"),
        ("", "uncategorized"),
    ] {
        let mut c = case();
        c.schedules[0].category_id = bill.into();
        let (behaved, _) = everyday(&c, &quarter(history, "food"), &[]);
        assert_eq!(behaved, 30_000, "bill {bill:?}, history {history:?}");
    }
    // With no category of its own, the target is found from the payments.
    let c = case();
    let (_, planned) = everyday(&c, &quarter("housing", "food"), &[("housing", 100_000)]);
    assert_eq!(planned, 0);
}

#[test]
fn a_price_change_is_still_the_bill_but_a_different_purchase_is_not() {
    let mut c = case();
    c.schedules[0].category_id = "housing".into();
    c.schedules[0].amount = 105_000;
    assert_eq!(everyday(&c, &quarter("housing", "food"), &[]).0, 30_000);
    // Another category, another amount: ordinary spending.
    assert_eq!(everyday(&c, &quarter("travel", "food"), &[]).0, 130_000);
}

#[test]
fn a_debt_payment_without_a_schedule_is_not_also_everyday_spending() {
    let mut c = case();
    c.schedules.clear();
    c.liabilities = vec![Liability {
        id: "car".into(),
        name: "Car loan".into(),
        owed: 1_000_000,
        minimum: 100_000,
        due_day: 1,
        ..Liability::default()
    }];
    assert_eq!(
        everyday(&c, &quarter("uncategorized", "food"), &[]).0,
        30_000
    );
}

fn deposit(id: &str, date: &str, amount: i64, income: bool) -> Posted {
    Posted {
        txn_id: id.into(),
        date: date.into(),
        account_id: "bank".into(),
        amount,
        categories: Vec::new(),
        income,
    }
}

fn pay_on(f: &Forecast) -> Vec<&str> {
    f.events
        .iter()
        .filter(|e| e.kind == "pay")
        .map(|e| e.date.as_str())
        .collect()
}

#[test]
fn pay_that_arrived_early_is_not_expected_again() {
    let mut c = case();
    assert_eq!(pay_on(&run(&c, "2027-01-13"))[0], "2027-01-15");
    c.posted = vec![deposit("p", "2027-01-12", 201_000, true)];
    let out = run(&c, "2027-01-13");
    assert_eq!(pay_on(&out)[0], "2027-01-29");
    assert_eq!(out.safe.until, "2027-01-29");
    // One deposit is one pay, not the next one as well.
    assert_eq!(pay_on(&run(&c, "2027-01-28"))[0], "2027-01-29");
}

#[test]
fn todays_pay_is_expected_until_it_arrives() {
    let mut c = case();
    let out = run(&c, "2027-01-15");
    assert_eq!(pay_on(&out)[0], "2027-01-15");
    // Not yet in the bank: today's money still has to last to the next pay.
    assert_eq!(out.safe.until, "2027-01-29");
    c.posted = vec![deposit("p", "2027-01-15", 200_000, true)];
    assert_eq!(pay_on(&run(&c, "2027-01-15"))[0], "2027-01-29");
}

#[test]
fn a_transfer_or_a_different_amount_is_not_pay() {
    let mut c = case();
    c.posted = vec![
        deposit("t", "2027-01-13", 200_000, false),
        deposit("r", "2027-01-13", 40_000, true),
        deposit("o", "2027-01-05", 200_000, true),
    ];
    assert_eq!(pay_on(&run(&c, "2027-01-13"))[0], "2027-01-15");
}
