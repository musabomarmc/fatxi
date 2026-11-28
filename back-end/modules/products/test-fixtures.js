// Shared fixtures for the Products module's integration tests (not a test file itself).
import { registerUser } from "../../tests/helpers.js";
import { User } from "../../models/user.model.js";

export async function makeAdmin() {
    const a = await registerUser({ firstName: "Amina", lastName: "Admin" });
    await User.updateOne({ email: a.email }, { role: "admin" });
    return a;
}

/** An employee with exactly these module permissions (set directly, as the Admin would). */
export async function makeEmployee(permissions = [], name = "Eli") {
    const e = await registerUser({ firstName: name, lastName: "Employee" });
    await User.updateOne({ email: e.email }, { role: "employee", permissions });
    return e;
}

export const LEVELS = () => [
    { levelName: "Piece", barcode: "P-0001", wholesalePrice: 1.3 },
    { levelName: "Box", conversionQuantity: 12, barcode: "B-0001", wholesalePrice: 14 },
    { levelName: "Carton", conversionQuantity: 2, barcode: "C-0001", wholesalePrice: 27 },
    { levelName: "Big Carton", conversionQuantity: 4, barcode: "BC-0001", wholesalePrice: 100 },
];

/** A category id for tests (finds one, or creates "General" when the client may). */
export async function categoryFor(c) {
    const list = await c.get("/api/product-categories");
    const first = list.body?.data?.items?.[0];
    if (first) return first.id;
    const made = await c.post("/api/product-categories").send({ name: "General" });
    return made.body?.data?.category?.id;
}

export async function createProduct(c, overrides = {}) {
    const res = await c.post("/api/products").send({ categoryId: await categoryFor(c), productName: "Mango Juice 250ml", keywords: ["juice"], minimumStockQuantity: 24, tracksExpiry: true, levels: LEVELS(), ...overrides });
    if (res.status !== 201) throw new Error(`create failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body.data.product;
}

export const level = (product, name) => product.levels.find((l) => l.levelName === name).id;

export const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

export async function receive(c, product, levelName, quantity, extra = {}) {
    return c.post("/api/inventory/receive").send({ productId: product.id, levelId: level(product, levelName), quantity, unitCost: 1, expiresAt: inDays(200), ...extra });
}

export const stockOf = async (c, product) => (await c.get(`/api/products/${product.id}`)).body.data.product.stock.quantity;
