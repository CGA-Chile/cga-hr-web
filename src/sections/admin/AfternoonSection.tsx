"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { saveAfternoonColor, setAfternoonRate } from "@/app/(app)/administracion/actions";
import { FormField } from "@/components/FormField";
import { adminCopy } from "@/copy/admin";
import {
  afternoonColorSchema,
  afternoonRateSchema,
  type AfternoonColorValues,
  type AfternoonRateInput,
  type AfternoonRateValues,
} from "@/schemas/admin";
import { formatPesos } from "@/utils/money";
import styles from "./Admin.module.css";
import { TaskColorPicker } from "./TaskColorPicker";

const copy = adminCopy.afternoon;

type AfternoonSectionProps = {
  /** The afternoon rate in the current version, or null while no version has one. */
  currentRate: number | null;
  color: string;
};

/**
 * The afternoon shift's amount and colour. The first amount is set here, in every version at
 * once; after that it changes like any rate, with a new version (docs/DOMAIN.md §5e).
 */
export function AfternoonSection({ currentRate, color }: AfternoonSectionProps) {
  return (
    <div className={styles.form}>
      <section className={styles.form}>
        <h2 className={styles.subtitle}>{copy.rateTitle}</h2>
        {currentRate === null ? (
          <FirstRateForm />
        ) : (
          <>
            <p>{copy.currentRate(formatPesos(currentRate))}</p>
            <p className={styles.muted}>{copy.rateInRates}</p>
          </>
        )}
      </section>
      <ColorForm color={color} />
    </div>
  );
}

function FirstRateForm() {
  const { register, handleSubmit, formState } = useForm<AfternoonRateInput, unknown, AfternoonRateValues>({
    resolver: zodResolver(afternoonRateSchema),
    defaultValues: { amount: "" },
  });
  const [refusal, setRefusal] = useState<string | null>(null);

  async function submit(values: AfternoonRateValues): Promise<void> {
    setRefusal((await setAfternoonRate(values))?.message ?? null);
  }

  return (
    <form onSubmit={handleSubmit(submit)} className={styles.form} noValidate>
      <p role="alert" className={styles.alert}>
        {copy.noRate}
      </p>
      <FormField label={copy.firstRate} hint={copy.firstRateHint} error={formState.errors.amount?.message}>
        <input type="number" inputMode="numeric" {...register("amount")} />
      </FormField>
      <SubmitRow refusal={refusal} submitting={formState.isSubmitting} />
    </form>
  );
}

function ColorForm({ color }: { color: string }) {
  const { control, handleSubmit, formState } = useForm<AfternoonColorValues>({
    resolver: zodResolver(afternoonColorSchema),
    defaultValues: { color },
  });
  const [result, setResult] = useState<{ refused: boolean; message: string } | null>(null);

  async function submit(values: AfternoonColorValues): Promise<void> {
    const refused = await saveAfternoonColor(values);
    setResult(refused ? { refused: true, message: refused.message } : { refused: false, message: copy.saved });
  }

  return (
    <form onSubmit={handleSubmit(submit)} className={styles.form} noValidate>
      <h2 className={styles.subtitle}>{copy.colorTitle}</h2>
      <Controller
        control={control}
        name="color"
        render={({ field, fieldState }) => (
          <TaskColorPicker
            value={field.value}
            onChange={(next) => {
              setResult(null);
              field.onChange(next);
            }}
            error={fieldState.error?.message}
            allowNone={false}
            hint={copy.colorHint}
          />
        )}
      />
      {result && !result.refused && (
        <p role="status" className={styles.muted}>
          {result.message}
        </p>
      )}
      <SubmitRow refusal={result?.refused ? result.message : null} submitting={formState.isSubmitting} />
    </form>
  );
}

function SubmitRow({ refusal, submitting }: { refusal: string | null; submitting: boolean }) {
  return (
    <>
      {refusal && (
        <p role="alert" className={styles.alert}>
          {refusal}
        </p>
      )}
      <button type="submit" className={styles.button} disabled={submitting}>
        {submitting ? adminCopy.saving : adminCopy.save}
      </button>
    </>
  );
}
