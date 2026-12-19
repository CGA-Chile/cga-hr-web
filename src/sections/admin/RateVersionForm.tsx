"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { createRateVersion } from "@/app/(app)/administracion/actions";
import { FormField } from "@/components/FormField";
import { adminCopy } from "@/copy/admin";
import { useServerSubmit } from "@/hooks/useServerSubmit";
import { rateVersionSchema, type RateVersionInput, type RateVersionValues } from "@/schemas/admin";
import styles from "./Admin.module.css";

type RateVersionFormProps = {
  /** Rate-bearing positions: bonus-eligible, not the scheme trigger. */
  positions: readonly { id: string; name: string }[];
  triggerNames: string;
  /** Every task, retired ones too: a cell marked before it was retired is still priced. */
  tasks: readonly { id: string; name: string }[];
  /** Without an afternoon rate the field is left out: the first one is set from Turno tarde. */
  defaults: RateVersionInput;
  doneHref: string;
};

/** Always a new version from a date; the current one is never edited. */
export function RateVersionForm({ positions, triggerNames, tasks, defaults, doneHref }: RateVersionFormProps) {
  const { register, handleSubmit, formState } = useForm<RateVersionInput, unknown, RateVersionValues>({
    resolver: zodResolver(rateVersionSchema),
    defaultValues: defaults,
  });
  const { serverError, submit } = useServerSubmit(createRateVersion, doneHref);
  const copy = adminCopy.rates;

  return (
    <form onSubmit={handleSubmit(submit)} className={styles.form} noValidate>
      <FormField label={copy.effectiveFrom} hint={copy.effectiveFromHint} error={formState.errors.effectiveFrom?.message}>
        <input type="date" {...register("effectiveFrom")} />
      </FormField>
      {positions.map((position) => (
        <FormField
          key={position.id}
          label={copy.rateFor(position.name)}
          error={formState.errors.rates?.[position.id]?.message}
        >
          <input type="number" inputMode="numeric" {...register(`rates.${position.id}`)} />
        </FormField>
      ))}
      {triggerNames && <p className={styles.muted}>{copy.noRateForTrigger(triggerNames)}</p>}
      {tasks.length > 0 && <p className={styles.muted}>{copy.tasksHint}</p>}
      {tasks.map((task) => (
        <FormField
          key={task.id}
          label={copy.taskRateFor(task.name)}
          error={formState.errors.taskRates?.[task.id]?.message}
        >
          <input type="number" inputMode="numeric" {...register(`taskRates.${task.id}`)} />
        </FormField>
      ))}
      {defaults.afternoonRate !== undefined && (
        <FormField
          label={copy.afternoonRate}
          hint={copy.afternoonRateHint}
          error={formState.errors.afternoonRate?.message}
        >
          <input type="number" inputMode="numeric" {...register("afternoonRate")} />
        </FormField>
      )}
      <FormField label={copy.dailyCap} error={formState.errors.dailyCap?.message}>
        <input type="number" inputMode="numeric" {...register("dailyCap")} />
      </FormField>
      <FormField label={copy.maxAmountPerPerson} error={formState.errors.maxAmountPerPerson?.message}>
        <input type="number" inputMode="numeric" {...register("maxAmountPerPerson")} />
      </FormField>
      <p className={styles.muted}>{copy.dayRatesHint}</p>
      <FormField label={copy.saturdayDayRate} error={formState.errors.saturdayDayRate?.message}>
        <input type="number" inputMode="numeric" {...register("saturdayDayRate")} />
      </FormField>
      <FormField label={copy.sundayDayRate} error={formState.errors.sundayDayRate?.message}>
        <input type="number" inputMode="numeric" {...register("sundayDayRate")} />
      </FormField>
      <FormField label={copy.holidayDayRate} error={formState.errors.holidayDayRate?.message}>
        <input type="number" inputMode="numeric" {...register("holidayDayRate")} />
      </FormField>
      <p className={styles.muted}>{copy.periodBonusesHint}</p>
      <FormField label={copy.productionAmount} error={formState.errors.productionAmount?.message}>
        <input type="number" inputMode="numeric" {...register("productionAmount")} />
      </FormField>
      <FormField label={copy.complianceAmount} error={formState.errors.complianceAmount?.message}>
        <input type="number" inputMode="numeric" {...register("complianceAmount")} />
      </FormField>
      <FormField label={copy.strikeDeduction} error={formState.errors.strikeDeduction?.message}>
        <input type="number" inputMode="numeric" {...register("strikeDeduction")} />
      </FormField>
      <FormField label={copy.strikeLimit} hint={copy.strikeLimitHint} error={formState.errors.strikeLimit?.message}>
        <input type="number" inputMode="numeric" {...register("strikeLimit")} />
      </FormField>
      {serverError && (
        <p role="alert" className={styles.alert}>
          {serverError}
        </p>
      )}
      <button type="submit" className={styles.primary}>
        {formState.isSubmitting ? adminCopy.saving : copy.new}
      </button>
    </form>
  );
}
