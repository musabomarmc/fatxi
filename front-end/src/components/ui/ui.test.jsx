import { useState } from "react";
import { describe, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CodeInput, Field, Input, Switch, Tabs } from "./index.js";

describe("Field", () => {
    test("wires label, hint and error to the control for screen readers", () => {
        render(
            <Field label="Email" hint="We never share it" error="Required">
                <Input />
            </Field>
        );
        const input = screen.getByLabelText("Email");
        expect(input).toHaveAttribute("aria-invalid", "true");
        expect(input).toHaveAccessibleDescription(/Required/);
    });
});

describe("Switch", () => {
    test("is a labelled switch that toggles", async () => {
        const onChange = vi.fn();
        render(<Switch checked={false} onChange={onChange} label="Sound" />);
        const sw = screen.getByRole("switch", { name: "Sound" });
        expect(sw).toHaveAttribute("aria-checked", "false");
        await userEvent.click(sw);
        expect(onChange).toHaveBeenCalledWith(true);
    });
});

describe("CodeInput", () => {
    test("accepts only digits and fires onComplete at six", async () => {
        const onComplete = vi.fn();
        function Harness() {
            const [v, setV] = useState("");
            return <CodeInput aria-label="Code" value={v} onChange={setV} onComplete={onComplete} />;
        }
        render(<Harness />);
        await userEvent.type(screen.getByLabelText("Code"), "12a34-56");
        expect(screen.getByLabelText("Code")).toHaveValue("123456");
        expect(onComplete).toHaveBeenCalledWith("123456");
    });
});

describe("Tabs", () => {
    test("arrow keys move selection (WAI-ARIA tabs pattern)", async () => {
        function Harness() {
            const [v, setV] = useState("a");
            return <Tabs label="T" value={v} onChange={setV} items={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} />;
        }
        render(<Harness />);
        screen.getByRole("tab", { name: "A" }).focus();
        await userEvent.keyboard("{ArrowRight}");
        expect(screen.getByRole("tab", { name: "B" })).toHaveAttribute("aria-selected", "true");
    });
});
