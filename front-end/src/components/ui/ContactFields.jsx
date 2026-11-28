import { Phone, UserRound } from "lucide-react";
import { Input } from "./Field.jsx";

/**
 * Optional name + phone for a single document (a Walking Customer sale, an Unknown Supplier purchase).
 * Printed on that invoice only — nothing is saved as a customer or supplier.
 */
export function ContactFields({ value, onChange, nameLabel, phoneLabel, hint }) {
    return (
        <div className="mt-3 space-y-1.5">
            <div className="grid gap-2 sm:grid-cols-2">
                <Input value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} placeholder={nameLabel} aria-label={nameLabel} autoComplete="off" maxLength={120} leftIcon={UserRound} />
                <Input type="tel" value={value.phone} onChange={(e) => onChange({ ...value, phone: e.target.value })} placeholder={phoneLabel} aria-label={phoneLabel} autoComplete="off" maxLength={30} leftIcon={Phone} />
            </div>
            {hint && <p className="text-xs text-fg-subtle">{hint}</p>}
        </div>
    );
}
