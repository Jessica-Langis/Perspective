//! Each thing is counted once, and a change in value is kept apart from money
//! put in. All data is synthetic.

use super::*;

fn account(id: &str, subtype: &str, liability: bool, opening: i64) -> Ledger {
    Ledger {
        id: id.into(),
        name: id.into(),
        liability,
        subtype: subtype.into(),
        postings: vec![("2027-01-01".into(), opening, true)],
    }
}

fn value(target: &str, date: &str, value: i64) -> Valuation {
    Valuation {
        target_id: target.into(),
        date: date.into(),
        value,
        ..Valuation::default()
    }
}

fn records() -> Records {
    let mut fund = value("broker", "2027-07-01", 1_200_000);
    let holding = |symbol: &str, class: &str, value| Holding {
        symbol: symbol.into(),
        class: class.into(),
        value,
        ..Holding::default()
    };
    fund.holdings = vec![
        holding("TOTAL", "usStock", 900_000),
        holding("ACME", "singleStock", 300_000),
    ];
    Records {
        accounts: vec![
            account("bank", "checking", false, 500_000),
            account("broker", "investment", false, 1_000_000),
            account("k401", "retirement", false, 2_000_000),
            account("house-account", "other", false, 30_000_000),
            account("mortgage", "loan", true, -25_000_000),
        ],
        assets: vec![Asset {
            id: "house".into(),
            name: "House".into(),
            liability_id: "mortgage".into(),
            account_id: "house-account".into(),
            ..Asset::default()
        }],
        valuations: vec![
            value("broker", "2027-01-01", 1_000_000),
            fund,
            value("house", "2027-06-01", 32_000_000),
        ],
        flows: vec![Flow {
            account_id: "broker".into(),
            date: "2027-04-01".into(),
            amount: 100_000,
            ..Flow::default()
        }],
    }
}

fn day(text: &str) -> Date {
    Date::parse(text).expect("date")
}

#[test]
fn at12a_each_thing_is_counted_once_by_group() {
    let r = report(&records(), day("2027-07-15"));
    let t = r.totals;
    // The statement replaces the ledger balance; the asset replaces its account.
    assert_eq!(
        (t.liquid, t.retirement, t.property, t.debts),
        (1_700_000, 2_000_000, 32_000_000, 25_000_000)
    );
    assert_eq!(t.net, 10_700_000);
    assert_eq!(r.equity[0].equity, 7_000_000);
    let class = |name: &str| {
        r.allocation
            .iter()
            .find(|s| s.name == name)
            .map(|s| s.value)
    };
    assert_eq!(
        (class("usStock"), class("notListed")),
        (Some(900_000), Some(2_000_000))
    );
    assert_eq!(r.allocation.iter().map(|s| s.value).sum::<i64>(), 3_200_000);
    assert_eq!(r.concentrated.len(), 0, "300,000 of 3,200,000 is under 10%");
    // Before the valuations the ledger figures stand, and history shows both.
    assert_eq!(r.history[0].date, "2027-01-31");
    assert_eq!(r.history[0].totals.property, 30_000_000);
    assert_eq!(r.history.last().map(|h| h.totals), Some(t));
    let mut heavy = records();
    heavy.valuations[1].holdings[1].value = 600_000;
    assert_eq!(
        report(&heavy, day("2027-07-15")).concentrated[0].name,
        "ACME"
    );
}

#[test]
fn at12b_value_change_is_separate_from_contributions() {
    let r = report(&records(), day("2027-07-15"));
    let p = &r.performance[0];
    assert_eq!(
        (p.contributed, p.gain, p.basis),
        (100_000, 100_000, "recorded")
    );
    // 1,000.00 of gain on 10,000.00 plus 1,000.00 held for about half the period.
    assert_eq!(p.return_bp, Some(952));
}

#[test]
fn growth_uses_only_the_rates_chosen() {
    let now = Invested {
        brokerage: 1_000_000,
        vehicle: 1_000_000,
        ..Invested::default()
    };
    let flat = project(now, &Assumptions::default(), 10_000);
    assert_eq!(
        (flat[0].brokerage, flat[0].retirement),
        (1_000_000, 120_000)
    );
    let a = Assumptions {
        brokerage_bp: 1_200,
        vehicle_loss_bp: 1_200,
        ..Assumptions::default()
    };
    let grown = project(now, &a, 0);
    assert_eq!(grown[0].brokerage, 1_126_825);
    assert!(grown[0].vehicle < 900_000);
    assert!(Assumptions {
        property_bp: 5_000,
        ..Assumptions::default()
    }
    .validate()
    .is_err());
}

/// A card paid past zero is money held, and lessens no other debt.
#[test]
fn a_card_in_credit_is_not_a_negative_debt() {
    let mut r = records();
    r.accounts.push(account("card", "creditCard", true, 30_000));
    let t = report(&r, day("2027-07-15")).totals;
    assert_eq!((t.liquid, t.debts), (1_730_000, 25_000_000));
    assert_eq!(t.net, 10_730_000);
}
