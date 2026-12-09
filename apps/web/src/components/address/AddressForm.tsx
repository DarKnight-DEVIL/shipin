"use client";

import { useId, useState } from "react";
import type { Address } from "@/types/address";
import CountrySelect from "./CountrySelect";
import InternationalPhoneInput from "./PhoneInput";

interface Props {
  initialData?: Partial<Address>;
  onSubmit: (
    data: Omit<Address, "id" | "createdAt" | "updatedAt">
  ) => Promise<void>;
  submitting?: boolean;
}

const inputClass =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-slate-400 focus:ring-2 focus:ring-slate-900/5 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:placeholder:text-slate-500 dark:focus:border-slate-500 dark:focus:ring-white/10";

const labelClass =
  "mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-400";

const errorClass = "mt-1 text-[11px] text-rose-600 dark:text-rose-400";

type FormState = {
  label: string;
  recipientName: string;
  phone: string;
  email: string;
  country: string;
  state: string;
  city: string;
  postalCode: string;
  addressLine1: string;
  addressLine2: string;
  isDefault: boolean;
};

type FormErrors = Partial<Record<keyof FormState, string>>;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function AddressForm({
  initialData,
  onSubmit,
  submitting = false,
}: Props) {
  const uid = useId();
  const fieldId = (key: keyof FormState) => `${uid}-${key}`;
  const errorId = (key: keyof FormState) => `${uid}-${key}-error`;

  const [form, setForm] = useState<FormState>({
    label: initialData?.label ?? "",
    recipientName: initialData?.recipientName ?? "",
    phone: initialData?.phone ?? "",
    email: initialData?.email ?? "",
    country: initialData?.country ?? "",
    state: initialData?.state ?? "",
    city: initialData?.city ?? "",
    postalCode: initialData?.postalCode ?? "",
    addressLine1: initialData?.addressLine1 ?? "",
    addressLine2: initialData?.addressLine2 ?? "",
    isDefault: initialData?.isDefault ?? false,
  });
  const [errors, setErrors] = useState<FormErrors>({});

  const update = (key: keyof FormState, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    // Clear the message as soon as the customer edits that field, so the error
    // never outlives the value it described.
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  };

  const validate = (): FormErrors => {
    const next: FormErrors = {};
    if (!form.label.trim()) next.label = "Enter a label, for example Home.";
    if (!form.recipientName.trim())
      next.recipientName = "Enter the recipient's full name.";
    if (!form.state.trim()) next.state = "Enter the state or region.";
    if (!form.city.trim()) next.city = "Enter the city.";
    if (!form.postalCode.trim()) next.postalCode = "Enter the postal code.";
    if (!form.addressLine1.trim())
      next.addressLine1 = "Enter the street address.";
    if (form.email.trim() && !EMAIL_PATTERN.test(form.email.trim()))
      next.email = "Enter a valid email address, or leave it empty.";
    return next;
  };

  const fieldProps = (key: keyof FormState) => ({
    id: fieldId(key),
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? errorId(key) : undefined,
  });

  const errorText = (key: keyof FormState) =>
    errors[key] ? (
      <p id={errorId(key)} role="alert" className={errorClass}>
        {errors[key]}
      </p>
    ) : null;

  return (
    <form
      data-session-draft
      // The browser's own bubble would fire before this handler and hide the
      // inline messages below. `required` stays for assistive tech.
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (submitting) return;
        const next = validate();
        if (Object.keys(next).length > 0) {
          setErrors(next);
          return;
        }
        await onSubmit(form);
      }}
      className="space-y-4"
    >
      {/* Label + recipient */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className={labelClass} htmlFor={fieldId("label")}>
            Label
          </label>
          <input
            {...fieldProps("label")}
            value={form.label}
            onChange={(e) => update("label", e.target.value)}
            placeholder="Home, Office…"
            className={inputClass}
            required
          />
          {errorText("label")}
        </div>
        <div>
          <label className={labelClass} htmlFor={fieldId("recipientName")}>
            Recipient
          </label>
          <input
            {...fieldProps("recipientName")}
            value={form.recipientName}
            onChange={(e) => update("recipientName", e.target.value)}
            placeholder="Full name"
            className={inputClass}
            required
          />
          {errorText("recipientName")}
        </div>
      </div>

      {/* Contact */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className={labelClass}>Phone</label>
          <InternationalPhoneInput
            value={form.phone}
            onChange={(value) => update("phone", value)}
          />
        </div>
        <div>
          <label className={labelClass} htmlFor={fieldId("email")}>
            Email <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <input
            {...fieldProps("email")}
            type="email"
            value={form.email}
            onChange={(e) => update("email", e.target.value)}
            placeholder="name@email.com"
            className={inputClass}
          />
          {errorText("email")}
        </div>
      </div>

      {/* Location */}
      <div>
        <label className={labelClass}>Country</label>
        <CountrySelect
          value={form.country}
          onChange={(value) => update("country", value)}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className={labelClass} htmlFor={fieldId("state")}>
            State / region
          </label>
          <input
            {...fieldProps("state")}
            value={form.state}
            onChange={(e) => update("state", e.target.value)}
            className={inputClass}
            required
          />
          {errorText("state")}
        </div>
        <div>
          <label className={labelClass} htmlFor={fieldId("city")}>
            City
          </label>
          <input
            {...fieldProps("city")}
            value={form.city}
            onChange={(e) => update("city", e.target.value)}
            className={inputClass}
            required
          />
          {errorText("city")}
        </div>
        <div>
          <label className={labelClass} htmlFor={fieldId("postalCode")}>
            Postal code
          </label>
          <input
            {...fieldProps("postalCode")}
            value={form.postalCode}
            onChange={(e) => update("postalCode", e.target.value)}
            className={inputClass}
            required
          />
          {errorText("postalCode")}
        </div>
      </div>

      <div>
        <label className={labelClass} htmlFor={fieldId("addressLine1")}>
          Street address
        </label>
        <input
          {...fieldProps("addressLine1")}
          value={form.addressLine1}
          onChange={(e) => update("addressLine1", e.target.value)}
          placeholder="House / flat, street"
          className={inputClass}
          required
        />
        {errorText("addressLine1")}
      </div>

      <div>
        <label className={labelClass} htmlFor={fieldId("addressLine2")}>
          Address line 2{" "}
          <span className="font-normal text-slate-400">(optional)</span>
        </label>
        <input
          {...fieldProps("addressLine2")}
          value={form.addressLine2}
          onChange={(e) => update("addressLine2", e.target.value)}
          placeholder="Landmark, building, floor…"
          className={inputClass}
        />
      </div>

      <label className="flex cursor-pointer select-none items-center gap-2.5 pt-1 text-sm text-slate-700 dark:text-slate-300">
        <input
          type="checkbox"
          checked={form.isDefault}
          onChange={(e) => update("isDefault", e.target.checked)}
          className="h-4 w-4 rounded border-slate-300 accent-slate-900 dark:accent-white"
        />
        Use as default for new requests
      </label>

      <button
        type="submit"
        disabled={submitting}
        className="mt-2 w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-60 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100"
      >
        {submitting ? "Saving…" : "Save address"}
      </button>
    </form>
  );
}
