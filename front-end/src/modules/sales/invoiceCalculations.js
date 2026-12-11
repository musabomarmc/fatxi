const MAX_QUANTITY = 1_000_000;

export function parseQuantity(value) {
    const text = String(value ?? "").trim();
    const quantity = /^\d+$/.test(text) ? Number(text) : 0;
    const valid = Number.isSafeInteger(quantity) && quantity > 0 && quantity <= MAX_QUANTITY;
    return { valid, value: valid ? quantity : 0 };
}

export function parseAmountMinor(value, decimals) {
    const text = String(value ?? "").trim();
    if (!text) return { valid: true, value: 0 };
    const match = /^(\d*)(?:\.(\d*))?$/.exec(text);
    if (!match || (!match[1] && match[2] === undefined)) return { valid: false, value: 0 };

    const scale = 10 ** decimals;
    const fraction = match[2] ?? "";
    if (fraction.replace(/0+$/, "").length > decimals) return { valid: false, value: 0 };

    const whole = Number(match[1] || 0);
    const fractional = Number(fraction.slice(0, decimals).padEnd(decimals, "0") || 0);
    const amount = whole * scale + fractional;
    return { valid: Number.isSafeInteger(amount), value: Number.isSafeInteger(amount) ? amount : 0 };
}

export function amountToMinor(value, decimals) {
    const amount = Number(value);
    const minor = Math.round((amount + Number.EPSILON) * 10 ** decimals);
    return Number.isFinite(amount) && Number.isSafeInteger(minor) ? minor : 0;
}

export function amountFromMinor(value, decimals) {
    return Number((value / 10 ** decimals).toFixed(decimals));
}

function allocateDiscount(lines, discount, subtotal) {
    const allocations = lines.map(() => 0);
    if (!discount || !subtotal) return allocations;

    const shares = lines.map((line, index) => {
        const numerator = BigInt(discount) * BigInt(line.lineTotalMinor);
        const denominator = BigInt(subtotal);
        allocations[index] = Number(numerator / denominator);
        return { index, remainder: numerator % denominator };
    });
    let remaining = discount - allocations.reduce((sum, amount) => sum + amount, 0);
    shares.sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1));
    for (let i = 0; remaining > 0; i++, remaining--) allocations[shares[i].index]++;
    return allocations;
}

export function calculateInvoice(lines, invoiceDiscount, decimals) {
    const calculatedLines = lines.map((line) => {
        const quantity = parseQuantity(line.quantity);
        const unitPrice = Number(line.unitPrice);
        const scaledUnitPrice = Math.round((unitPrice + Number.EPSILON) * 10 ** decimals);
        const priceValid = Number.isFinite(unitPrice) && unitPrice >= 0 && Number.isSafeInteger(scaledUnitPrice);
        const unitPriceMinor = priceValid ? scaledUnitPrice : 0;
        const gross = unitPriceMinor * quantity.value;
        const grossValid = priceValid && Number.isSafeInteger(gross);
        const grossMinor = grossValid ? gross : 0;
        const requestedDiscount = parseAmountMinor(line.discount, decimals);
        const discountValid = grossValid && requestedDiscount.valid && requestedDiscount.value <= grossMinor;
        const discountMinor = discountValid ? requestedDiscount.value : 0;
        const lineTotalMinor = grossMinor - discountMinor;
        const costProvided = line.unitCost !== undefined && line.unitCost !== null && line.unitCost !== "";
        const unitCost = Number(line.unitCost);
        const costKnown = Number.isFinite(unitCost) && unitCost > 0;
        const costInputValid = !costProvided || (Number.isFinite(unitCost) && unitCost >= 0);
        const cost = unitCost * quantity.value;
        const scaledCost = Math.round((cost + Number.EPSILON) * 10 ** decimals);
        const costValid = costInputValid && (!costKnown || (quantity.valid && Number.isFinite(cost) && Number.isSafeInteger(scaledCost)));
        const costMinor = costKnown && costValid ? scaledCost : null;

        return {
            quantity: quantity.value,
            quantityValid: quantity.valid,
            priceValid,
            grossValid,
            grossMinor,
            discountMinor,
            discountValid,
            lineTotalMinor,
            costMinor,
            costValid,
            profitMinor: null,
        };
    });

    const subtotalMinor = calculatedLines.reduce((sum, line) => sum + line.lineTotalMinor, 0);
    const requestedInvoiceDiscount = parseAmountMinor(invoiceDiscount, decimals);
    const subtotalValid = Number.isSafeInteger(subtotalMinor);
    const invoiceDiscountValid = subtotalValid && requestedInvoiceDiscount.valid && requestedInvoiceDiscount.value <= subtotalMinor;
    const invoiceDiscountMinor = invoiceDiscountValid ? requestedInvoiceDiscount.value : 0;
    const totalMinor = subtotalMinor - invoiceDiscountMinor;
    const valid = calculatedLines.every((line) =>
        line.quantityValid && line.priceValid && line.grossValid && line.discountValid && line.costValid
    ) && invoiceDiscountValid;
    const allocations = valid ? allocateDiscount(calculatedLines, invoiceDiscountMinor, subtotalMinor) : calculatedLines.map(() => 0);

    if (valid) {
        calculatedLines.forEach((line, index) => {
            if (line.costMinor !== null) {
                const profit = line.lineTotalMinor - allocations[index] - line.costMinor;
                if (Number.isSafeInteger(profit)) line.profitMinor = profit;
            }
        });
    }

    const hasCompleteCosts = calculatedLines.length > 0 && calculatedLines.every((line) => line.profitMinor !== null);
    const totalProfit = calculatedLines.reduce((sum, line) => sum + (line.profitMinor ?? 0), 0);
    const profitMinor = valid && hasCompleteCosts
        && Number.isSafeInteger(totalProfit)
        ? totalProfit
        : null;

    return {
        lines: calculatedLines,
        subtotalMinor,
        invoiceDiscountMinor,
        invoiceDiscountValid,
        totalMinor,
        profitMinor,
        valid,
    };
}
