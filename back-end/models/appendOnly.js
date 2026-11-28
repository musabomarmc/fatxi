/**
 * Mongoose plugin: make a collection append-only through the application.
 * Inserts are allowed; every update, replace and delete path throws. Corrections are made by
 * writing NEW records (reversals/adjustments), so the history can't be rewritten or hidden.
 */
const QUERY_WRITES = ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace", "deleteOne", "deleteMany", "findOneAndDelete"];

export function appendOnly(schema, { name = "This record" } = {}) {
    const deny = () => {
        throw new Error(`${name} history is append-only and can't be changed or deleted`);
    };
    schema.pre(QUERY_WRITES, { document: false, query: true }, deny);
    schema.pre(["deleteOne", "updateOne"], { document: true, query: false }, deny);
    schema.pre("save", function () {
        if (!this.isNew) deny();
    });
    schema.pre("bulkWrite", deny);
}
