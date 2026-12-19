const people = (count: number) => (count === 1 ? "1 persona" : `${count} personas`);

export const summaryCopy = {
  title: "Resumen del día",
  equalShare: (presence: string, amount: string) =>
    `Reparto igualitario — ${presence}. Todos los puestos de la línea ganan ${amount}.`,
  triggerPresence: (count: number, positionName: string) => `hay ${people(count)} en ${positionName}`,
  positionRate: (triggerNames: string) =>
    `Tarifa por puesto — no hay nadie en ${triggerNames}. Cada puesto gana su tarifa.`,
  dayRate: (reason: string, amount: string) =>
    `Bono día no hábil — ${reason}. Todos los que trabajaron ganan ${amount}, sin importar el puesto.`,
  dayRateReasons: { SATURDAY: "es sábado", SUNDAY: "es domingo", HOLIDAY: "es feriado", WEEKDAY: "RRHH fijó un monto para esta fecha" },
  dayRateSetForDate: "Monto fijado por RRHH para esta fecha.",
  noLine: "Nadie trabajó hoy en la línea de cardas. No hay bono.",
  nobodyWorked: "Nadie trabajó este día. No hay bono.",
  noSettings: "No hay tarifas vigentes para esta fecha. Pídele al administrador que las registre.",
  employeeColumn: "Trabajador",
  positionColumn: "Puesto",
  amountColumn: "Monto",
  total: "Total del día",
  onTask: (task: string) => `${task}, $0`,
  tasksTitle: "Tareas con bono",
  tasksHint: "Ese día ganan solo el bono de la tarea. No entra en el total de la línea ni en el tope.",
  taskLine: (task: string, count: number, total: string) => `${task}: ${people(count)} · ${total}`,
  onAfternoon: "Turno tarde, $0",
  afternoonTitle: "Turno tarde",
  afternoonHint: "Ganan solo el monto de tarde, en cualquier puesto. No entra en el total de la línea ni en el tope.",
  afternoonLine: (count: number, total: string) => `${people(count)} · ${total}`,
  incomplete: (late: boolean, leftEarly: boolean) =>
    `${late && leftEarly ? "Atraso y salida temprana" : late ? "Atraso" : "Salida temprana"}, $0`,
  aboveCap: (total: string, cap: string) => `Total del día: ${total} — sobre el tope de ${cap}.`,
  duplicateAffectsAmount: (positionName: string, count: number) =>
    `${positionName} tiene ${people(count)} — afecta el monto del día.`,
  duplicate: (positionName: string, count: number) => `${positionName} tiene ${people(count)}: debería tener una.`,
  noDuplicates: "No hay puestos repetidos este día.",
  duplicateHarmlessToday: (positionName: string, count: number) =>
    `${positionName} tiene ${people(count)} — hoy no afecta el monto.`,
  or: " ni ",
  and: " y ",
} as const;
