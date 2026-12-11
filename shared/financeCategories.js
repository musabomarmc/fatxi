/**
 * Other financial transactions (Finance → Other transactions): money that moves without being a sale,
 * a purchase or an ordinary expense. Each category has an accounting class, so that nothing which is
 * not income reaches the Profit & Loss:
 *
 *   equity     capital put in or taken out by the owner / partners (never revenue or expense)
 *   liability  money the business owes back: loans, customer advances (never income)
 *   asset      money owed to the business: supplier advances (never an expense)
 *   settlement a refund that settles an earlier sale or purchase (never income or expense)
 *   income     other income (Profit & Loss: "Other income")
 *   expense    other costs (Profit & Loss: "Other expenses")
 *   opening    the balance an account had when Fatxi started recording it
 *   transfer   between the business's own accounts (never income or expense)
 *
 * `party`: who the money comes from / goes to — "owner" and "partner" link to a partner (and can change
 * their money in Partners), "customer" / "supplier" link to that record, "lender" is a name.
 */
export const FINANCE_CATEGORIES = [
    // Money in
    { id: "owner_capital", direction: "in", class: "equity", label: "Owner capital contribution", party: "owner" },
    { id: "partner_capital", direction: "in", class: "equity", label: "Partner capital contribution", party: "partner" },
    { id: "loan_received", direction: "in", class: "liability", label: "Loan received", party: "lender", loan: "loan" },
    { id: "customer_advance", direction: "in", class: "liability", label: "Customer advance", party: "customer" },
    { id: "supplier_refund", direction: "in", class: "settlement", label: "Supplier refund", party: "supplier" },
    { id: "partner_loan", direction: "in", class: "liability", label: "Partner loan", party: "partner", loan: "partner_loan" },
    { id: "interest_received", direction: "in", class: "income", label: "Interest received", party: "any" },
    { id: "opening_balance", direction: "in", class: "opening", label: "Opening balance", party: "none" },
    { id: "other_receipt", direction: "in", class: "income", label: "Other receipt", party: "any" },
    // Money out
    { id: "owner_withdrawal", direction: "out", class: "equity", label: "Owner withdrawal", party: "owner" },
    { id: "partner_withdrawal", direction: "out", class: "equity", label: "Partner withdrawal", party: "partner" },
    { id: "loan_repayment", direction: "out", class: "liability", label: "Loan repayment", party: "lender", loan: "loan" },
    { id: "customer_refund", direction: "out", class: "liability", label: "Customer refund", party: "customer" },
    { id: "supplier_advance", direction: "out", class: "asset", label: "Supplier advance", party: "supplier" },
    { id: "partner_loan_repayment", direction: "out", class: "liability", label: "Partner loan repayment", party: "partner", loan: "partner_loan" },
    { id: "bank_charges", direction: "out", class: "expense", label: "Bank charges", party: "none" },
    { id: "other_payment", direction: "out", class: "expense", label: "Other payment", party: "any" },
    // Between the business's own accounts
    { id: "transfer", direction: "transfer", class: "transfer", label: "Transfer between accounts", party: "none" },
];

export const FINANCE_CATEGORY = Object.fromEntries(FINANCE_CATEGORIES.map((c) => [c.id, c]));
export const FINANCE_CATEGORY_IDS = FINANCE_CATEGORIES.map((c) => c.id);
