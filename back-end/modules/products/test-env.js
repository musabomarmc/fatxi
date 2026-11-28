process.env.TEST_MODULES = "products";
// Fixed currency settings so a developer's .env can't change test expectations.
process.env.PRODUCTS_CURRENCY = "USD";
process.env.PRODUCTS_CURRENCY_DECIMALS = "2";
