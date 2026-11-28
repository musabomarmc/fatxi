import { useState } from "react";
import { BadgeCheck, Briefcase, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "../../lib/api.js";
import { invalidate, useApiQuery } from "../../hooks/index.js";
import { useToast } from "../../providers/ToastProvider.jsx";
import { Alert, Badge, Button, Checkbox, ConfirmDialog, Dialog, EmptyState, Field, Input, Select, SkeletonList, Textarea } from "../../components/ui/index.js";
import { tx } from "../../i18n/tx.js";

/**
 * Role templates (job roles): named permission sets — Manager, Accountant, Inventory manager, Salesperson
 * and custom ones. Applying a template only fills an employee's checkboxes; saving is the normal, audited
 * permission change (and asks for the password again).
 */

export const useRoleTemplates = () => useApiQuery("/staff/role-templates", { staleMs: 60_000 });

/** Picker shown above an employee's permissions. `onApply(template)` fills the checkboxes. */
export function ApplyTemplate({ onApply, current }) {
    const { data } = useRoleTemplates();
    const [id, setId] = useState("");
    const items = data?.items ?? [];
    const chosen = items.find((t) => t.id === id);
    // Which template matches the employee's permissions exactly (if any).
    const match = items.find((t) => t.permissions.length === current.size && t.permissions.every((p) => current.has(p)));
    return (
        <div className="rounded-2xl border border-line bg-surface-2/50 p-4">
            <div className="flex flex-wrap items-end gap-3">
                <Field label={tx("Job role")} className="min-w-[14rem] flex-1">
                    <Select value={id} onChange={(e) => setId(e.target.value)} options={[{ value: "", label: tx("Choose a role template…") }, ...items.map((t) => ({ value: t.id, label: `${t.name} · ${tx("{{v0}} permissions", { v0: t.permissions.length })}` }))]} />
                </Field>
                <Button variant="secondary" leftIcon={BadgeCheck} disabled={!chosen} onClick={() => onApply(chosen)}>
                    {tx("Apply")}
                </Button>
            </div>
            <p className="mt-2 text-xs text-fg-muted">
                {chosen ? chosen.description || tx("Replaces the ticked permissions below with this role's set. Nothing is saved until you press Save permissions.") : match ? tx("Matches the “{{v0}}” role exactly.", { v0: match.name }) : tx("Pick a job role to fill the permissions in one step, then adjust if needed.")}
            </p>
        </div>
    );
}

/** Manage templates: list, add, edit, delete (built-ins can be edited but not deleted). */
export function RoleTemplatesDialog({ open, onClose, groups }) {
    const { data, reload } = useRoleTemplates();
    const [editing, setEditing] = useState(null); // template or {} for new
    const [deleting, setDeleting] = useState(null);
    const toast = useToast();
    const remove = async () => {
        try {
            await api.delete(`/staff/role-templates/${deleting.id}`);
            toast.success(tx("Role template deleted"), deleting.name);
            setDeleting(null);
            invalidate("/staff/role-templates");
            reload();
        } catch (err) {
            toast.fromError(err, tx("That didn't work"));
        }
    };
    return (
        <Dialog open={open} onClose={onClose} icon={Briefcase} title={tx("Role templates")} description={tx("Job roles you can give an employee in one step. Every permission is still checked by the server.")} size="lg" footer={<Button onClick={onClose}>{tx("Done")}</Button>}>
            {editing ? (
                <TemplateEditor template={editing} groups={groups} onCancel={() => setEditing(null)} onSaved={() => { setEditing(null); invalidate("/staff/role-templates"); reload(); }} />
            ) : (
                <div className="space-y-3">
                    <Button size="sm" leftIcon={Plus} onClick={() => setEditing({})}>
                        {tx("New role template")}
                    </Button>
                    {!data ? (
                        <SkeletonList rows={4} />
                    ) : !data.items.length ? (
                        <EmptyState compact icon={Briefcase} title={tx("No role templates yet")} />
                    ) : (
                        <ul className="divide-y divide-line rounded-xl border border-line">
                            {data.items.map((t) => (
                                <li key={t.id} className="flex items-start gap-3 px-4 py-3">
                                    <div className="min-w-0 flex-1">
                                        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
                                            {t.name}
                                            {t.builtIn && <Badge tone="info">{tx("Built-in")}</Badge>}
                                            <span className="text-xs font-normal text-fg-subtle">{tx("{{v0}} permissions", { v0: t.permissions.length })}</span>
                                        </p>
                                        {t.description && <p className="text-xs text-fg-muted">{t.description}</p>}
                                    </div>
                                    <Button size="xs" variant="ghost" leftIcon={Pencil} onClick={() => setEditing(t)}>
                                        {tx("Edit")}
                                    </Button>
                                    {!t.builtIn && (
                                        <Button size="xs" variant="ghost" leftIcon={Trash2} className="text-danger" onClick={() => setDeleting(t)}>
                                            {tx("Delete")}
                                        </Button>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
            <ConfirmDialog open={Boolean(deleting)} onClose={() => setDeleting(null)} onConfirm={remove} title={tx("Delete “{{v0}}”?", { v0: deleting?.name ?? "" })} description={tx("Employees keep the permissions they have now; only the template goes.")} confirmLabel={tx("Delete")} />
        </Dialog>
    );
}

function TemplateEditor({ template, groups, onCancel, onSaved }) {
    const toast = useToast();
    const [name, setName] = useState(template.name ?? "");
    const [description, setDescription] = useState(template.description ?? "");
    const [perms, setPerms] = useState(() => new Set(template.permissions ?? []));
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState(null);
    const toggle = (p, on) =>
        setPerms((s) => {
            const n = new Set(s);
            on ? n.add(p) : n.delete(p);
            return n;
        });
    const save = async () => {
        setBusy(true);
        setProblem(null);
        try {
            const body = { name, description, permissions: [...perms] };
            if (template.id) await api.put(`/staff/role-templates/${template.id}`, body);
            else await api.post("/staff/role-templates", body);
            toast.success(tx("Role template saved"), name);
            onSaved();
        } catch (err) {
            setProblem(err.message);
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="space-y-4">
            {problem && <Alert tone="danger">{problem}</Alert>}
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label={tx("Name")}>
                    <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={tx("e.g. Cashier")} />
                </Field>
                <Field label={tx("Description")} optional>
                    <Textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} rows={1} />
                </Field>
            </div>
            <div className="max-h-[45vh] space-y-4 overflow-y-auto pr-1">
                {groups.map((g) => (
                    <fieldset key={g.id}>
                        <legend className="mb-2 text-sm font-semibold text-fg">{tx(g.label)}</legend>
                        <div className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-2">
                            {g.permissions.map((p) => (
                                <Checkbox key={p.id} checked={perms.has(p.id)} onChange={(on) => toggle(p.id, on)} label={tx(p.label)} />
                            ))}
                        </div>
                    </fieldset>
                ))}
            </div>
            <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={onCancel}>
                    {tx("Cancel")}
                </Button>
                <Button loading={busy} disabled={name.trim().length < 2} onClick={save}>
                    {tx("Save role template")}
                </Button>
            </div>
        </div>
    );
}
