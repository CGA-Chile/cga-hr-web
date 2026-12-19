# Dominio — App de Asignación de Puestos y Bono de Línea

Reglas de negocio, modelo de datos y decisiones de producto. Es la versión **versionada y
pública** del documento de producto interno.

> **Sobre los montos de este documento.** Este repositorio es público. Las tarifas que
> aparecen acá son **valores de ejemplo**, no los de producción. Preservan la estructura de
> cada regla y de cada caso de prueba —las proporciones, los empates, los truncamientos— pero
> no las cifras reales.
>
> Esto no debilita nada: los montos reales **nunca** viven en el código. Están en las tablas
> `bonus_settings` y `bonus_position_rates`, versionados por vigencia, y se cargan con un
> script de seed que no se versiona. Los tests del módulo de cálculo construyen sus propias
> tarifas de fixture, exactamente como se documentan acá.
>
> El documento interno con las cifras reales es `BRIEF-app-bonos-carda.md`, está en
> `.gitignore` y vive fuera del repositorio.

---

## 1. Contexto

Planta manufacturera de productos de algodón. Todos los días el supervisor de producción
asigna a cada trabajador a un puesto: una máquina, bodega, aseo, mantención. La asignación
cambia día a día y hoy vive en una planilla de Google Sheets con forma de matriz — una fila
por persona, una columna por día, el nombre del puesto escrito en la celda.

Los trabajadores de la línea de cardas (Rieter + ACM) reciben un **bono diario** que se paga a
fin de mes. Además, casi todo el personal recibe dos **bonos del período**, producción y
cumplimiento, que se reparten por día hábil asistido (sección 5b). RRHH consolida ese bono en una planilla mensual que envía al family office para
que gestione los pagos.

Hasta hace poco el bono tenía tarifa fija por puesto y calcularlo era contar apariciones en la
planilla. Se agregó un segundo esquema —cuando hay packing en línea de la ACM— que cambia los
montos de todos los puestos de la línea, y eso volvió el cálculo en planilla frágil y propenso
a errores que hay que corregirle a los usuarios.

**Esta app reemplaza la planilla de asignación diaria y automatiza el cálculo del bono.**

## 2. Objetivo

1. Que el supervisor registre la asignación diaria de todo el personal desde el computador o
   el celular.
2. Que el bono se calcule solo.
3. Que RRHH exporte, para el cierre del mes, el total de bono por persona.

## 3. Fuera de alcance

Explícito para evitar deriva: el dominio invita a construir un módulo de RRHH completo, y no
es lo que se está pidiendo.

- Cualquier otro bono: limpieza, turno noche. El monto del día de sábados, domingos y feriados
  está dentro (sección 5), los bonos de producción y cumplimiento también (sección 5b), y la
  descarga de camión entra como la primera tarea con bono (sección 5c).
- Horas extras. El atraso y la salida temprana sí están dentro, como marcas que quitan el bono del
  día (sección 5), y la asistencia se lee de Workera (sección 5d).
- Integración con software de remuneraciones, ERP o cualquier otro sistema externo. Workera es la
  única excepción, y es de solo lectura: la app nunca escribe en él.
- Migración de datos históricos. **La app parte de cero.** Si se necesita un día anterior, se
  ingresa a mano por la app.
- Funcionamiento offline con réplica local de la base.

## 4. Usuarios

Cuatro usuarios nominados. No hay registro público ni acceso anónimo. Los nombres de usuario
reales están en el documento interno y en el seed; acá se describen por rol.

| Perfil | Rol | Qué hace |
|---|---|---|
| Encargado de la asignación | `editor` | Registra la asignación diaria. Uso principal. |
| Supervisor de producción | `supervisor` | Ayuda a registrar la asignación y marca atrasos y salidas tempranas. **No ve montos.** |
| RRHH | `admin` | Consulta, corrige y exporta el reporte del cierre. Ingresa la fecha de término del período abierto y registra las amonestaciones. Da de alta y desactiva trabajadores. |
| Administrador | `admin` | Todo lo anterior + puestos, tarifas y cierres. |

RRHH tiene rol `admin` y por lo tanto puede todo lo que puede el administrador; la tabla describe
para qué usa cada perfil la app, no un límite de permisos. Ver `docs/adr/0019`.

El `supervisor` escribe asignaciones, atrasos y salidas tempranas igual que un editor, y ve la planilla, la vista del
día y los días con avisos, pero sin una sola cifra: ni totales, ni bono por persona, ni tarifas.
De los avisos ve los puestos repetidos, que es lo que puede corregir. No entra a cierres, reporte,
revisión ni administración, no cambia la fecha de cierre, no marca feriados y no ve ni registra
amonestaciones. La base de datos le
niega las tarifas, la configuración y las validaciones de exceso; ver `docs/adr/0013`.

**Restricción de diseño:** varios usuarios tienen alfabetización digital limitada. Interfaz
simple y tolerante al error, aunque la lógica interna sea compleja. Pocos elementos por
pantalla, texto legible, ninguna acción destructiva a un clic de distancia.

---

## 5. Reglas de cálculo del bono

Es el corazón de la app. Va en `src/domain/bonus/` como módulo puro: sin acceso a datos, sin
red, sin leer la fecha del reloj del sistema. Entrada: las asignaciones del día más los
parámetros vigentes. Salida: el monto por trabajador.

### Puestos bonificables

`RIETER`, `ACM`, `ENCAJADOR_ACM`, `ALIMENTADOR_RIETER`, `PACKING_ACM`, `MANTAS_RIETER`. Ningún
otro, incluido `PACKING` genérico y la carda antigua.

**Esta lista es dato, no código.** Vive en la columna `positions.bonus_eligible`. El módulo de
cálculo nunca compara contra una lista literal de códigos: recibe los puestos con su bandera y
la respeta. Agregar un puesto bonificable en el futuro debe ser una fila, no un deploy.

### Esquema del día

Que `PACKING_ACM` cambie el esquema **también es dato**, no código. Vive en una segunda columna,
`positions.triggers_equal_share`, por la misma razón que la anterior: sin ella el módulo tendría
que reconocer el código `PACKING_ACM` y la regla de arriba sería falsa. Ver `docs/adr/0007`.

```
hasSchemeTrigger = existe al menos una asignación cuyo puesto tiene triggers_equal_share
scheme = hasSchemeTrigger ? EQUAL_SHARE : POSITION_RATE
```

No hay marca manual. El esquema se deriva de los datos. Hoy los puestos con esa bandera son
`PACKING_ACM` y `MANTAS_RIETER` (la Rieter haciendo mantas, con 3 o 4 personas); cuántos son es
una circunstancia del catálogo, no un supuesto del cálculo.

Antes que todo eso va el **monto del día**: si la fecha es sábado, domingo o feriado, el esquema es
`DAY_RATE` y ni las tarifas ni los disparadores importan.

```
scheme = dayRate(fecha) ? DAY_RATE : hasSchemeTrigger ? EQUAL_SHARE : POSITION_RATE
```

### POSITION_RATE — sin packing en línea

Tarifa fija por puesto. **Valores de ejemplo:**

| Puesto | Monto de ejemplo |
|---|---|
| RIETER | 4.000 |
| ACM | 4.000 |
| ENCAJADOR_ACM | 4.000 |
| ALIMENTADOR_RIETER | 3.000 |

Solo cobra quien está asignado. **Si un puesto queda vacío, su monto no se reparte entre los
demás**: el total del día baja y ya.

`PACKING_ACM` es bonificable pero **no tiene fila en `bonus_position_rates`**, y eso es
correcto, no un dato faltante: su sola presencia fuerza `EQUAL_SHARE`, así que nunca se evalúa
bajo `POSITION_RATE`. El módulo de cálculo no debe tratar la ausencia de esa tarifa como
error.

### EQUAL_SHARE — con packing en línea

Todos los asignados a puestos bonificables ganan lo mismo, sin distinción de puesto:

```
n = cantidad de asignaciones a puestos bonificables ese día
amountPerPerson = floor( min( maxAmountPerPerson , dailyCap / n ) )
```

Valores de ejemplo: `maxAmountPerPerson = 2.500`, `dailyCap = 15.000`.

La fórmula codifica dos reglas del negocio a la vez: la empresa no reparte más que el tope en
un día por este bono, y nadie recibe más del máximo individual aunque el grupo sea chico —
esto último existe para no premiar a quien haga el trabajo de dos.

Truncamiento hacia abajo, al peso, para no pasarse del tope por redondeo. El truncamiento
puede dejar el total apenas bajo el tope; es correcto y esperado.

### DAY_RATE — sábados, domingos y feriados

En pantalla se llama **Bono día no hábil**.

Todos los que **trabajaron** ese día ganan el mismo monto fijo, sin importar el puesto ni si es de
la línea de cardas: bodega gana lo mismo que el operario de la Rieter. Trabajó quien tiene un
puesto que no es ausencia (las faltas, `LICENCIA`, `VACACIONES`). Ver `docs/adr/0012`.

- El monto por defecto vive en `bonus_settings`, uno por tipo de día: sábado, domingo y feriado.
  Una vigencia sin esos montos es anterior a la regla, y bajo ella ningún día es `DAY_RATE`.
- RRHH marca los feriados, uno por fecha, y puede fijar otro monto para una fecha puntual. Ese
  monto gana sobre el por defecto, y hasta convierte un día hábil cualquiera en `DAY_RATE`.
- El tope diario **no aplica**: el total es monto × personas y puede superar el tope varias veces
  sin que sea una anomalía.
- Un puesto de tarifa duplicado se sigue marcando, callado, porque no cambia el monto.

La regla vive dos veces, en `src/domain/bonus/dayRate.ts` y en `private.is_day_rate_date` en SQL,
porque el cierre y la lista de revisión tienen que saber qué asignaciones paga un día sin correr
el cálculo. Cambian juntas.

### El tope diario limita lo que se **liquida**, no lo que se calcula

Regla explícita, porque es la pregunta que todos hacen. La respuesta tiene dos mitades y
confundirlas es lo que hacía parecer que los documentos se contradecían.

**Dentro del cálculo,** `dailyCap` es un parámetro **de la fórmula de `EQUAL_SHARE`** y de nada
más. Bajo `POSITION_RATE` el total del día es la suma simple de las tarifas de los puestos
efectivamente ocupados, sin recorte.

Con datos correctos eso no puede exceder el tope: las cuatro tarifas suman exactamente el tope
(4.000 × 3 + 3.000 = 15.000). Solo lo excede si un puesto de línea quedó con **más de un
ocupante**, que es un error de asignación.

Y durante el mes, cuando eso pasa, **la app no lo bloquea ni lo corrige**: calcula el monto real,
lo muestra y marca el día. La responsabilidad de no equivocarse es del usuario; el rol de la app
es hacer visible lo que pasó. Un total sobre el tope es exactamente el tipo de error que salta
solo si se muestra, y que se vuelve invisible si la app lo recorta en silencio.

**Al liquidar, el tope sí manda.** El período no se puede cerrar mientras algún día que ese
cierre vaya a liquidar tenga una anomalía corregible. Es la **compuerta de cierre**, y es el
único lugar donde la app se niega a seguir: cerrar es un acto administrativo deliberado, no la
carga diaria de datos que el patrón 5 de `CLAUDE.md` protege. Ver `docs/adr/0006`.

La única excepción es un exceso que ya no se puede corregir —un arrastre sobre un día cuyos
montos están congelados— y ese exige la validación registrada del admin. Ver `docs/adr/0008`.

### Ocupación duplicada de un puesto

El índice único es `(date, employee_id)`: garantiza que **nadie cobre dos bonos el mismo día**,
pero no impide que dos personas queden asignadas al mismo puesto.

- **No se bloquea al escribir.** Es un estado posible del sistema y hay que calcularlo, no
  rechazarlo. Además es un estado de paso obligatorio: para intercambiar a dos personas entre
  RIETER y ACM hay que pasar por un momento en que las dos están en el mismo puesto.
- Bajo `POSITION_RATE`: cada asignación cobra la tarifa de su puesto. Dos personas en RIETER
  cobran 4.000 cada una. El total del día sube por encima del tope y se marca:
  *"Rieter tiene 2 personas — afecta el monto del día."*
- Bajo `EQUAL_SHARE`: no afecta el monto, solo aumenta `n`. **Se marca igual, más callado:**
  *"Rieter tiene 2 personas — hoy no afecta el monto."* La razón es que el esquema es derivado:
  el duplicado inofensivo de hoy se vuelve caro en el instante en que alguien borra la única
  asignación con `triggers_equal_share` y el día cae de vuelta a `POSITION_RATE`, sin que nadie
  haya tocado el duplicado.
- Un puesto con `triggers_equal_share` admite varios ocupantes **legítimamente** y no se marca
  nunca. La marca aplica solo a los cuatro puestos de tarifa.
- **La compuerta de cierre la resuelve.** El duplicado se puede arrastrar durante el mes, pero no
  puede sobrevivir al cierre: el admin reasigna a la persona sobrante a otro puesto o la deja sin
  asignación. La app nunca elige por él.

### Casos de prueba obligatorios

Con los valores de ejemplo de arriba. Los tests construyen estas tarifas como fixture; no leen
la configuración de producción.

| # | Escenario | Esperado |
|---|---|---|
| 1 | 4 puestos POSITION_RATE completos | 4.000 / 4.000 / 4.000 / 3.000 · total 15.000 |
| 2 | POSITION_RATE sin operario ACM | 4.000 / 4.000 / 3.000 · total 11.000, sin redistribuir |
| 3 | POSITION_RATE solo con operario Rieter | 4.000 · total 4.000 |
| 4 | 4 puestos + 2 PACKING_ACM (n=6) | 2.500 c/u · total 15.000 |
| 5 | 4 puestos + 1 PACKING_ACM (n=5) | 2.500 c/u · total 12.500 |
| 6 | 4 puestos + 3 PACKING_ACM (n=7) | 2.142 c/u · total 14.994 |
| 7 | 30 personas en puestos bonificables | 500 c/u · total 15.000 |
| 8 | 3 puestos + 1 PACKING_ACM (n=4) | 2.500 c/u · total 10.000 |
| 9 | Día sin asignaciones bonificables | nadie cobra · total 0 |
| 10 | Persona con puesto de tipo ausencia | no cobra, no cuenta para n |
| 11 | Sábado bajo una vigencia sin monto del día | cobra igual que un día hábil |
| 12 | Cambio de tarifas a mitad de cierre | cada día usa los parámetros vigentes en esa fecha |
| 13 | 2 personas en RIETER + los otros 3 puestos | 4.000 / 4.000 / 4.000 / 4.000 / 3.000 · total 19.000, **sobre el tope, marcado, no recortado** |
| 14 | 2 personas en RIETER + 1 PACKING_ACM (n=6) | 2.500 c/u · total 15.000, sin marca de tope |
| 15 | Monto del día con línea y bodega | todos el monto del día, sin importar el puesto |
| 16 | Monto del día con una ausencia | la ausencia no cobra |
| 17 | Monto del día con PACKING_ACM | gana el monto del día, no reparto igualitario |
| 18 | Monto del día sobre el tope | sin marca de tope |
| 19 | Atrasado en RIETER bajo POSITION_RATE | 0, la tarifa no se reparte |
| 20 | Atrasado bajo EQUAL_SHARE | 0, no cuenta para n |
| 21 | Atrasado en RIETER + otro en RIETER | el otro cobra, sin marca de duplicado |
| 22 | Salida temprana en RIETER bajo POSITION_RATE | 0, la tarifa no se reparte |
| 23 | Salida temprana bajo EQUAL_SHARE | 0, no cuenta para n |
| 24 | Salida temprana en RIETER + otro en RIETER | el otro cobra, sin marca de duplicado |
| 25 | Salida temprana en un día con monto del día | 0 |

Los casos 13 y 14 son la contraparte de la regla anterior y no pueden faltar: el 13 prueba que
`POSITION_RATE` no recorta, el 14 que la duplicación es inocua **para el monto** bajo
`EQUAL_SHARE`. Ojo con el 14: "sin marca de tope" es literal y sigue vigente, pero el día sí
lleva la marca callada de puesto duplicado. Son dos marcas distintas y el caso solo afirma la
ausencia de una.

Los veinticinco cubren el módulo de cálculo y nada más. La compuerta de cierre, el arrastre y la
validación del exceso son reglas de liquidación, no de cálculo: viven fuera de
`src/domain/bonus/` y se prueban aparte.

### Reglas transversales

- El bono es **por día completo**. No hay medios bonos ni prorrateo por horas.
- Estar asignado a un puesto equivale a haber trabajado el día completo, salvo que el **día esté
  incompleto**: la asignación tiene la marca de **atraso**, la de **salida temprana**, o las dos.
  Esa persona sigue en su puesto en la planilla, pero para el bono no está: no cobra en ningún
  esquema, no cuenta para `n` y no cuenta como ocupante al buscar duplicados, así que quien la
  cubrió cobra sin marca. Se liquida en 0. La asistencia se compara con Workera (sección 5d).
- El atraso se registra **con aviso** o **sin aviso**. Para el bono da lo mismo; el aviso queda como
  registro para RRHH. La salida temprana no lleva aviso. Los atrasos marcados antes de que existiera
  el aviso no lo tienen, y se muestran solo como "Atraso".
- Las marcas son de quien vino. Una ausencia (las faltas, licencia, vacaciones) no puede llevarlas:
  al asignar una ausencia, la base de datos borra las marcas de la celda.
- Aplica todos los días trabajados. Sábados, domingos y feriados se pagan con el monto del día.
- Nadie cobra dos bonos el mismo día. Está garantizado por el índice único de la sección 6.
- Una persona con `active = false` que tiene asignaciones dentro del rango consultado **sí
  aparece** en ese rango (caso: desvinculado a mitad de mes). En rangos posteriores a su última
  asignación deja de aparecer.
- **La fecha del dominio es la de Chile.** `assignments.date` es un `date` sin hora, pero alguien
  tiene que decidir qué es "hoy" cuando el supervisor abre la app. Se resuelve siempre en
  `America/Santiago`. Si se resolviera en UTC, entre las 21:00 y la medianoche de Chile el bono
  quedaría registrado en el día siguiente. Fuera de la capa de presentación no se usa `new Date()`
  sin zona horaria explícita; el módulo de cálculo, que no lee el reloj, no se ve afectado.

### `PACKING` vs `PACKING_ACM`

`Packing` genérico se usa para packing de cualquier producto —absorbentes, copos, prensado—
con hasta 6 personas el mismo día, y **no genera bono**. `PACKING_ACM` es un puesto distinto y
nuevo, y es el único que cambia el esquema del día. En el selector de puestos tienen que estar
visualmente separados: confundirlos cambia el bono de todo el equipo de la línea.

---

## 5b. Bonos del período: producción y cumplimiento

Dos bonos que no son diarios: cada uno es un monto **por período**, repartido en partes iguales
entre los días hábiles. Se informan separados del bono de cardas y del bono día no hábil, y
separados entre sí. Ver `docs/adr/0016`.

Van en `src/domain/periodBonus/`, con las mismas reglas que el cálculo diario: funciones puras,
montos enteros, truncamiento hacia abajo, ningún monto en el código.

### Día hábil y divisor

**Día hábil** es un lunes a viernes que no es feriado ni tiene un monto del día fijado por RRHH. Es
la misma regla que decide el `DAY_RATE`, mirada desde el otro lado: un día que se paga como día no
hábil no cuenta en el divisor. Si la planta no operó un día hábil, RRHH lo marca como feriado y sale
del divisor.

El divisor es la cantidad de días hábiles del período, el mismo para todos. Como depende de la
fecha de término, que RRHH puede mover hasta el cierre, los montos de estos bonos son estimados
mientras el período está abierto.

**Asistió** quien tiene ese día hábil un puesto que no es ausencia. A diferencia de "trabajó"
(sección 5), un día incompleto **sí** cuenta: el atraso y la salida temprana quitan el bono del día,
no el del período.

### Producción

```
producción = floor( montoProducción × díasEnPuestoDeProducción / díasHábiles )
```

Solo suman los días hábiles asistidos en un **puesto de producción** (`positions.production_bonus`):
hoy todos los puestos de trabajo menos Bodega, Mantención y Supervisor. Quien estuvo 19 días en
Bodega y 1 en la Rieter cobra la parte de ese único día. Multiplicar antes de dividir hace que quien
asistió todos los días hábiles cobre exactamente el monto, sin perder pesos por redondeo.

### Cumplimiento

```
bruto        = floor( montoCumplimiento × díasEnPuestoDeCumplimiento / díasHábiles )
cumplimiento = incumplimientos >= límite ? 0 : max( 0, bruto − incumplimientos × descuento )
```

- **Puesto de cumplimiento** (`positions.compliance_bonus`): hoy todos los de trabajo menos
  Mantención y Supervisor. Bodega gana cumplimiento aunque no gane producción.
- **Incumplimiento:** cada atraso, con o sin aviso, y cada Falta sin aviso
  (`positions.compliance_strike`). Cuenta en cualquier día del período, sábado incluido. Si RRHH no
  quiere castigar un atraso, lo perdona (sección 5d). La salida temprana y la Falta con aviso no son
  incumplimientos; la falta con aviso solo pierde su parte del día.
- El descuento es sobre lo ganado, nunca deja el bono bajo cero, y al llegar al límite el bono es 0.

### Amonestación

Una carta de amonestación entregada en el período, por cualquier motivo, deja **los dos** bonos en 0
para esa persona en ese período. Se registra por persona y por período, con una nota opcional. La
registran RRHH y el admin mientras el período está abierto. No afecta el bono de cardas ni el bono
día no hábil.

### Vigencia de los montos

Los cuatro parámetros (monto de producción, monto de cumplimiento, descuento por incumplimiento y
límite de incumplimientos) viven en `bonus_settings`, juntos o ninguno. Un período usa la vigencia en
vigor **en su fecha de término**, así que un cambio de monto alcanza a todo el período abierto. Una
vigencia sin estos parámetros es anterior a la regla, y bajo ella el período no paga estos bonos.

### Casos de prueba obligatorios

Valores de ejemplo: producción 21.000, cumplimiento 12.600, descuento 1.500, límite 3.

| # | Escenario | Esperado |
|---|---|---|
| P1 | 21 días hábiles, asiste los 21 en RIETER | producción 21.000 · cumplimiento 12.600 |
| P2 | 21 días hábiles, asiste 20 | producción 20.000 · cumplimiento 12.000 |
| P3 | 22 días hábiles, asiste los 22 | producción 21.000, sin pérdida por redondeo |
| P4 | 22 días hábiles, asiste 21 | producción 20.045 (truncado) |
| P5 | 19 días en BODEGA y 1 en RIETER, de 20 | producción 1.050 · cumplimiento 12.600 |
| P6 | Todo el período en MANTENCION | producción 0 · cumplimiento 0 |
| P7 | Sábado en RIETER | no suma días ni cuenta en el divisor |
| P8 | Feriado en día hábil | fuera del divisor |
| P9 | Día hábil con monto del día fijado por RRHH | fuera del divisor |
| P10 | Un atraso, asiste todos los días | cumplimiento 12.600 − 1.500; producción completa |
| P11 | Un atraso y una Falta sin aviso | dos descuentos; el día de la falta no suma |
| P12 | Tres incumplimientos | cumplimiento 0; producción no cambia |
| P13 | Descuento mayor que lo ganado | cumplimiento 0, nunca negativo |
| P14 | Salida temprana | el día suma, sin descuento |
| P15 | Falta con aviso | el día no suma, sin descuento |
| P16 | Atraso un sábado | descuenta |
| P17 | Amonestación | producción 0 · cumplimiento 0 |
| P18 | Período sin días hábiles | 0, sin dividir por cero |
| P19 | Arrastre: día hábil ingresado tarde en un período cerrado | total recalculado con sus montos congelados, menos lo ya pagado |
| P20 | Arrastre con un incumplimiento ingresado tarde | no descuenta: se usan los incumplimientos congelados |
| P21 | Arrastre de un período con amonestación | 0 |

---

## 5c. Tareas con bono

Una **tarea con bono** es una marca que se pone en la celda **encima del puesto**: la persona sigue
en su puesto en la planilla, y además hizo la tarea. La primera es la descarga de camión de
mercadería, que no ocurre todos los días y paga un monto fijo a cada persona que descargó. El
catálogo es dato: el admin crea la tarea siguiente sin un deploy. Ver `docs/adr/0021`.

### La tarea es el único bono del día

- Quien tiene una tarea gana **solo** el monto de la tarea ese día, aunque sea menor que la tarifa
  de su puesto. No gana tarifa de puesto, ni reparto igualitario, ni bono día no hábil.
- Para la línea de cardas se trata igual que un día incompleto: no cobra, su tarifa no se reparte,
  no cuenta para `n` y no cuenta como ocupante al buscar duplicados, así que quien lo cubrió cobra
  sin marca.
- El monto de la tarea no entra en el total de la línea ni en el tope diario.
- El atraso y la salida temprana **no** quitan la tarea: el trabajo se hizo.
- Una ausencia no puede tener tarea: al asignarla, la base de datos borra la tarea de la celda.
- Como máximo **una tarea por celda**.
- Los bonos del período no cambian: el día cuenta según el puesto de la celda.

### Color

Cada tarea puede tener un color, que elige el admin: uno de la lista o uno propio. En la planilla, la
celda de quien tiene la tarea se pinta con ese color en vez del color de su puesto, para distinguir
de un vistazo a quienes hacen la tarea. El turno tarde tiene su propio color (sección 5e). Sin color,
la celda queda como siempre, con el color del puesto y el ícono de la tarea. El color no cambia
ningún monto. Ver `docs/adr/0024`.

### Monto y vigencia

Monto fijo por persona y por día, sin reparto. Vive en la vigencia de tarifas, en
`bonus_task_rates`, y cada día usa el monto vigente en su fecha. Al crear una tarea, su monto se
guarda en todas las vigencias: ninguna fecha la tiene todavía, así que no cambia nada ya pagado.
Cambiar el monto después es crear una vigencia nueva.

### Liquidación

- El cierre liquida cada tarea una sola vez por persona y fecha, en `bonus_task_settlements`.
- Una tarea marcada tarde en un período cerrado se arrastra al cierre siguiente.
- Si el bono de cardas o el monto del día de esa fecha ya estaba congelado, se paga **el monto de la
  tarea menos lo ya pagado ese día**, nunca menos de 0.
- Cambiar la tarea de una fecha de un período cerrado aparece en la lista de revisión.

### Casos de prueba obligatorios

Con los valores de ejemplo de la sección 5 y una tarea de 3.000.

| # | Escenario | Esperado |
|---|---|---|
| 26 | Tarea en RIETER bajo POSITION_RATE | 0 en la línea, la tarifa no se reparte, 3.000 por la tarea |
| 27 | Tarea bajo EQUAL_SHARE | no cuenta para `n` |
| 28 | Tarea en RIETER + otro en RIETER | el otro cobra, sin marca de duplicado |
| 29 | Tarea en un día con monto del día | 3.000 por la tarea, no el monto del día |
| 30 | Tarea con atraso y salida temprana | 3.000 por la tarea |
| 31 | 4 puestos + tarea en BODEGA | total de la línea 15.000, sin marca de tope; 3.000 aparte |
| 32 | Tarea marcada sobre un día que ya pagó 2.000 | arrastre de 1.000 |
| 33 | Tarea marcada sobre un día que ya pagó 4.000 | arrastre de 0 |

---

## 5d. Asistencia desde Workera

Workera, el reloj de huella, es la fuente de verdad de la asistencia y el registro legal. La app lo
lee y nunca escribe en él: si una marcación está mal, se corrige en Workera. Las ausencias siguen en
la app. Los permisos de Workera se ignoran, porque su clasificación no es confiable y la planilla
suele estar más al día en licencias y vacaciones. Ver `docs/adr/0022`.

### Lectura

- Cada noche se releen los últimos 7 días, para que entren las correcciones hechas en Workera.
- Un admin puede pedir una relectura eligiendo un rango de fechas.
- La primera lectura parte desde el inicio del período abierto.
- Se guarda solo persona, fecha y hora, tipo y estado de cada marcación. Las marcaciones inactivas no
  cuentan.
- Del día se usa la primera entrada y la última salida.
- Las personas se cruzan por RUT. Un admin confirma el mapeo desde un botón; la app propone las
  coincidencias, y nunca crea ni desactiva trabajadores por su cuenta.

### Descuadre de asistencia

Es una anomalía: se recalcula, no se reconoce, y desaparece al corregir la planilla o Workera.

| Celda | Marcó | No marcó |
|---|---|---|
| Vacía | Descuadre | Falta automática |
| Puesto de trabajo | Sin problema | Descuadre |
| Licencia, Vacaciones, FCA o FSA | Descuadre | Sin problema |

Si la marcación está incompleta, también es descuadre. Es la misma marca en todos los casos, y su nota
dice el motivo:

| Caso | Nota |
|---|---|
| Vacía, marcó | "Marcó en Workera y no tiene puesto" |
| Puesto, no marcó | "Tiene puesto y no marcó en Workera" |
| Ausencia, marcó | "Figura ausente y marcó en Workera" |
| Marcación incompleta | "Olvidó marcar la entrada" o "Olvidó marcar la salida" |

### Atraso y salida temprana

- Se calculan comparando la marcación con el horario de Workera de ese día, más una **tolerancia** única
  en minutos que define el admin. Parte en 0.
- Cambiar la tolerancia recalcula los días de los períodos abiertos, salvo los ya liquidados.
- Un día sin horario cuenta como asistencia y no tiene atraso ni salida temprana.
- Una marcación incompleta no produce marcas: un olvido de huella no cuesta el bono por sí solo.
- Los botones del panel se reemplazan por el dato de Workera. Si la marcación está a la hora, nadie
  puede poner un atraso. El aviso del atraso se sigue agregando a mano.
- La fecha de inicio de la etapa (`attendance_settings.applies_from`) y la tolerancia
  (`tolerance_minutes`) las fija el admin en Sincronización. La marca la **escribe el sistema**: al
  asignar un puesto se deriva en la misma operación, y el recálculo (tras cada lectura y al cambiar la
  tolerancia o la fecha) la corrige después. El historial distingue quién la escribió en la columna
  `source` (`MANUAL` o `WORKERA`). La regla vive en `src/domain/attendance/marks.ts` y en
  `private.derive_attendance_marks`, y cambian juntas. Ver `docs/adr/0023`.
- Un admin puede **perdonar** una marca, de a una o en bloque por fecha, con motivo obligatorio. El perdón
  quita la marca y su efecto en el bono, y la lectura no la vuelve a poner.

### Falta automática

Si la celda está vacía y la persona no marcó, la app registra Falta sin aviso con la nota "Registrada
automáticamente por falta de marcación en Workera".

- Solo si la persona está activa en ambos sistemas, tiene horario ese día, la fecha no es feriado y
  la lectura de ese día fue exitosa.
- Solo llena celdas vacías: nunca sobrescribe vacaciones, licencias ni otro valor ingresado.
- Descuenta como una Falta sin aviso desde que se registra, esté confirmada o no.
- El supervisor, el editor o el admin la confirman, una a una o en bloque por fecha. Cambiarla a mano también la
  resuelve.
- Si una relectura muestra que la persona marcó y la falta sigue sin confirmar ni cambiar, la app la
  quita. Si ya fue confirmada o cambiada, no la toca y queda el descuadre.

### Días liquidados

La lectura no cambia marcas ni montos de un día liquidado. Solo se muestra el descuadre.

### Etapas

Cada etapa parte en una fecha que configura el admin.

1. **Mostrar:** se ven los descuadres. No toca el pago ni bloquea el cierre.
2. **Aplicar:** desde el inicio de un período futuro, se escriben marcas y faltas automáticas, y se
   activa la compuerta de cierre (sección 7). Los días anteriores conservan sus marcas manuales.

---

## 5e. Turno tarde

La planta trabaja un **turno tarde** algunos días de la semana. Todavía no es permanente. El turno es
un dato de cada asignación: **mañana**, que es lo de siempre y el valor por defecto, o **tarde**. No es
un puesto ni una tarea con bono. Ver `docs/adr/0025`.

### El turno de la celda

- Sigue habiendo una asignación por persona y día: nadie trabaja los dos turnos el mismo día.
- Todos los puestos de trabajo se pueden asignar en la tarde.
- Una ausencia no tiene turno. Si se asigna una ausencia en la tarde, la base de datos la guarda
  como mañana en vez de rechazarla.

### El bono de tarde es el único bono del día

- Quien trabaja en la tarde gana un **monto de tarde** fijo por persona y día, igual para cualquier
  puesto. No gana tarifa de puesto, ni reparto igualitario, ni bono día no hábil.
- La tarde queda **fuera de la línea de cardas**: no cuenta para `n`, no entra en el total de la línea
  ni en el tope diario, no cuenta como ocupante al buscar duplicados y no dispara `EQUAL_SHARE`. El
  esquema del día se deriva solo de las asignaciones de la mañana.
- El atraso y la salida temprana **no** quitan el bono de tarde, pero el atraso sigue siendo un
  incumplimiento para el bono de cumplimiento, igual que en la mañana.
- Una tarea con bono sobre una asignación de tarde gana: la tarea es el único bono (sección 5c).
- Los bonos del período no cambian: un día de tarde cuenta según el puesto de la celda, igual que
  uno de mañana.

### Monto y vigencia

El monto de tarde vive en `bonus_settings`, junto con las demás tarifas, y cada día usa el vigente en
su fecha. El primer monto se guarda en todas las vigencias que no tienen uno: ninguna fecha era de
tarde antes, así que no cambia nada ya pagado. Cambiarlo después es crear una vigencia nueva. Una
tarde en una fecha cuya vigencia no tiene monto de tarde es un error de configuración, nunca un 0:
esa fecha queda sin tarifas, marcada en la planilla, y el cierre no la liquida hasta que el admin fije
el monto.

### Color

El admin elige el color del turno tarde. En la planilla, la celda de tarde se pinta con ese color. Si
una celda tiene varias razones para pintarse, gana la primera de esta lista:

1. Puesto repetido (la pintura fuerte de siempre).
2. Color de la tarea con bono.
3. Color del turno tarde.
4. Color del puesto.

El texto se pone en blanco o negro según cuál se lea mejor sobre el fondo, como en las tareas.

### Liquidación

- El cierre liquida la tarde una sola vez por persona y fecha, en `afternoon_settlements`.
- Una tarde ingresada en un período cerrado se arrastra al cierre siguiente, por **el monto de tarde
  menos lo ya pagado ese día**, nunca menos de 0. Es la misma regla que la de las tareas.
- Cambiar el turno de una fecha de un período cerrado aparece en la lista de revisión.
- El supervisor nunca ve el monto (`docs/adr/0013`).

### Por confirmar con RRHH

Estas dos reglas se aplican así hasta que RRHH las confirme, y están hechas para cambiarse fácil:

- Dos personas en el mismo puesto en la tarde **no** se marcan como puesto repetido.
- Un sábado, domingo o feriado en la tarde paga el monto de tarde, no el monto del día.

### Casos de prueba obligatorios

Con los valores de ejemplo de la sección 5, una tarea de 3.000 y un monto de tarde de 5.000.

| # | Escenario | Esperado |
|---|---|---|
| 34 | 4 puestos de mañana + tarde en ACM | mañana 4.000 / 4.000 / 4.000 / 3.000 · total de la línea 15.000, sin marca de duplicado; 5.000 por la tarde aparte |
| 35 | 4 puestos de mañana + tarde en PACKING_ACM | POSITION_RATE: la tarde no dispara el reparto igualitario |
| 36 | 4 puestos + 1 PACKING_ACM de mañana + tarde en ACM | 2.500 c/u (n=5) · total 12.500; 5.000 por la tarde |
| 37 | Tarde en BODEGA | 5.000 |
| 38 | Tarde con atraso y salida temprana | 5.000 |
| 39 | Tarde con tarea | 3.000 por la tarea, nada por la tarde |
| 40 | Tarde en un sábado | 5.000, no el monto del día (por confirmar) |
| 41 | 2 personas en ACM en la tarde | 5.000 c/u, sin marca de duplicado (por confirmar) |
| 42 | Tarde con una vigencia sin monto de tarde | error de configuración, no 0 |
| 43 | Ausencia asignada en la tarde | se guarda como mañana, no cobra |
| 44 | Día pagado a 4.000 en la mañana y cambiado a tarde después del cierre | arrastre de 1.000 e ítem de revisión |
| 45 | Sábado pagado con un monto del día de 6.000 y cambiado a tarde después del cierre | arrastre de 0 e ítem de revisión |
| P22 | Atraso en la tarde | cumplimiento descuenta 1.500; la tarde paga 5.000 |
| P23 | Día hábil de tarde en RIETER | suma a producción y a cumplimiento como uno de mañana |

---

## 6. Modelo de datos

PostgreSQL sobre Supabase. Nombres en inglés (ver `CLAUDE.md`). El proceso para introducir
cambios de schema está en `CONTRIBUTING.md` §6 y es más restrictivo de lo habitual: hay un solo
proyecto Supabase y es producción.

### Base para todas las entidades

```
id           uuid pk default gen_random_uuid()
created_at   timestamptz not null default now()
updated_at   timestamptz not null default now()   -- vía trigger, no desde el código
deleted_at   timestamptz null                     -- soft delete
```

**Detalle crítico con soft delete:** los índices únicos deben ser parciales
(`WHERE deleted_at IS NULL`). Sin eso, borrar y volver a crear una asignación del mismo día
choca contra la constraint.

### profiles

Extiende `auth.users` de Supabase. **Es la fuente del rol** y por lo tanto de todas las
policies de RLS. Sin esta tabla no hay forma de expresar "solo admin puede editar una
asignación liquidada" dentro de la base.

```
id    uuid pk references auth.users(id)
role  text not null    -- 'admin' | 'editor'
```

Se puebla con un trigger sobre `auth.users`, no desde el código de aplicación. El rol nunca se
lee desde el cliente para tomar decisiones de seguridad: la policy de RLS lo consulta en el
servidor. Ocultar un botón en la UI es cortesía, no control de acceso.

El rol sale de `app_metadata` del usuario de Auth, que solo el `service_role` puede escribir. Un
usuario sin rol no tiene perfil vigente, y sin perfil vigente todas las policies niegan: ni lee
ni escribe. El registro público está deshabilitado (`[auth] enable_signup = false`).

### employees

```
first_name, last_name  text not null
national_id            text unique          -- RUT, sin puntos, con guión
active                 boolean not null default true
```

Sin `display_order`: se ordena por nombre.

### positions

```
code                  text unique not null    -- 'RIETER', 'PACKING_ACM', ...
name                  text not null           -- etiqueta visible, en español
abbreviation          text not null           -- 'RIE', 'PACM', ...: lo que muestra cada celda de la planilla
type                  text not null           -- 'WORK' | 'ABSENCE'
bonus_eligible        boolean not null default false
triggers_equal_share  boolean not null default false
production_bonus      boolean not null default false   -- suma días al bono de producción
compliance_bonus      boolean not null default false   -- suma días al bono de cumplimiento
compliance_strike     boolean not null default false   -- la ausencia es un incumplimiento (Falta sin aviso)
display_order         int not null
active                boolean not null default true

check (not triggers_equal_share or bonus_eligible)
check (not production_bonus or type = 'WORK')
check (not compliance_bonus or type = 'WORK')
check (not compliance_strike or type = 'ABSENCE')
```

El `check` prohíbe la única combinación sin sentido: un puesto que cambie cómo se paga toda la
línea sin pagarle nada a quien lo ocupa. Hacer imposible ese estado sale más barato que enseñarle
al módulo de cálculo a defenderse de él, y deja `n` bien definido.

`display_order` existe por una razón concreta: alfabéticamente `Packing` y `Packing ACM` quedan
pegados en el selector, que es el error más caro posible. El orden manual permite separarlos y
poner arriba los cinco puestos de la línea.

`type = 'ABSENCE'` cubre `Falta con aviso`, `Falta sin aviso`, `Licencia` y `Vacaciones`: la
persona no vino, y por eso una ausencia nunca va junto a un puesto de trabajo. El aviso no cambia el
bono, que es cero en los dos casos; queda como registro. La celda en blanco sigue significando
ausente, como en la planilla actual; los puestos de ausencia son opcionales y solo para cuando se
quiera dejar constancia del motivo.

`active = false` retira un puesto: las celdas pasadas lo siguen mostrando, pero el selector ya no lo
ofrece. Así se retiró `Falta`, que existía antes de separar el aviso. Sus asignaciones no dicen si
hubo aviso, y renombrarla habría inventado ese dato para todas las faltas anteriores.

### assignments

```
date                   date not null
employee_id            uuid fk employees
position_id            uuid fk positions
note                   text
settled_in_period_id   uuid fk periods null    -- ver sección 7
settled_amount         int null                -- monto liquidado, congelado al cierre
late                   boolean not null default false
late_notified          boolean null            -- con o sin aviso; nulo si no hay atraso
left_early             boolean not null default false
production_settled_in_period_id  uuid fk periods null   -- el cierre que contó el día para producción
compliance_settled_in_period_id  uuid fk periods null   -- ídem para cumplimiento
bonus_task_id          uuid fk bonus_tasks null   -- tarea con bono (sección 5c); nula en una ausencia
shift                  shift not null default 'MORNING'   -- 'MORNING' | 'AFTERNOON' (sección 5e); mañana en una ausencia
created_by             uuid fk auth.users
updated_by             uuid fk auth.users

unique (date, employee_id) where deleted_at is null
```

El índice único es estructural y **no debe relajarse**: una persona ocupa un solo puesto por
día. Eso hace imposible por construcción que alguien cobre dos bonos el mismo día. Nótese que
**no** impide dos personas en el mismo puesto — eso es deliberado, ver sección 5.

### bonus_settings

Parámetros versionados por vigencia. **Nunca hardcodear montos.** Al cambiar una tarifa se crea
una vigencia nueva; los cierres ya calculados no se recalculan.

```
effective_from          date not null
effective_to            date null           -- null = vigente
daily_cap               int not null
max_amount_per_person   int not null
saturday_day_rate       int null            -- los tres juntos, o ninguno
sunday_day_rate         int null
holiday_day_rate        int null
production_amount       int null            -- los cuatro juntos, o ninguno (sección 5b)
compliance_amount       int null
strike_deduction        int null
strike_limit            int null
afternoon_rate          int null            -- monto de tarde (sección 5e); null = vigencia anterior al turno tarde
```

### calendar_dates

Lo que RRHH registra de una fecha: si es feriado y, si corresponde, un monto del día distinto
al por defecto. Una fecha sin fila es un día corriente. Sus cambios quedan en
`calendar_date_history`, con el mismo contrato que `assignment_history`.

```
date        date not null        -- único entre las filas vivas
holiday     boolean not null
day_rate    int null             -- null = el monto por defecto de su tipo de día
```

### bonus_position_rates

```
bonus_settings_id  uuid fk
position_id        uuid fk
amount             int not null
unique (bonus_settings_id, position_id)
```

Un puesto bonificable puede no tener fila acá: ver `PACKING_ACM` en la sección 5.

### bonus_tasks

El catálogo de tareas con bono (sección 5c). Todos los miembros lo leen, porque el supervisor marca
tareas; solo el admin lo escribe.

```
name     text not null        -- único entre las filas vivas; 'Descarga de camión'
active   boolean not null default true
color    text                 -- '#rrggbb' en minúsculas; null = el color del puesto
```

### bonus_task_rates

```
bonus_settings_id  uuid fk
bonus_task_id      uuid fk
amount             int not null
unique (bonus_settings_id, bonus_task_id)
```

Como las tarifas de puesto, el supervisor no la lee.

### periods

```
name          text not null        -- 'Julio 2026'
start_date    date not null
end_date      date not null
status        text not null        -- 'OPEN' | 'CLOSED'
closed_at     timestamptz
closed_by     uuid fk auth.users
```

Al cerrar, el período congela los términos de sus bonos del período, si tenía: `working_days`,
`production_amount`, `compliance_amount`, `strike_deduction` y `strike_limit`. Nulos en un período
abierto y en uno cerrado sin esos bonos.

Períodos contiguos, sin huecos ni traslapes. Al crear uno, `start_date` se precarga con
`end_date` del anterior + 1 día y no es editable; `end_date` sí, mientras el período esté abierto
y ningún otro lo siga. Ver sección 7.

`closed_at` y `closed_by` los estampa la base al pasar a `CLOSED`, igual que `updated_at`: la lista
de revisión los compara contra el historial, así que tienen que salir del mismo reloj y no pueden
venir del cliente.

La contigüidad se valida con una **constraint de exclusión** sobre `daterange(start_date,
end_date, '[]')`, lo que requiere habilitar la extensión `btree_gist` en la primera migración:

```sql
create extension if not exists btree_gist;

alter table periods add constraint periods_no_overlap
  exclude using gist (daterange(start_date, end_date, '[]') with &&)
  where (deleted_at is null);
```

### reprimands

Una amonestación: una persona, un período. Quitarla es borrarla lógicamente, así queda el rastro de
quién la puso y quién la quitó. Solo RRHH y el admin la leen o la escriben, y solo mientras el
período está abierto.

```
period_id     uuid fk periods
employee_id   uuid fk employees
note          text
created_by    uuid fk auth.users
deleted_by    uuid fk auth.users null

unique (period_id, employee_id) where deleted_at is null
```

### period_bonus_settlements

Append-only, escrita solo por `close_period`. Una fila por cierre, período de origen, persona y
bono. El período de origen es el que contiene los días; es distinto del que cierra cuando la fila
es un arrastre.

```
period_id          uuid fk periods      -- el cierre que la liquidó
origin_period_id   uuid fk periods      -- el período al que pertenecen los días
employee_id        uuid fk employees
bonus              text                 -- 'PRODUCTION' | 'COMPLIANCE'
days               int                  -- días que esta fila contó
strikes            int                  -- incumplimientos congelados del período de origen
reprimanded        boolean
amount             int
```

### bonus_task_settlements

Append-only, escrita solo por `close_period`. Una fila por persona y fecha, nunca dos: una tarea se
paga una vez. `amount` es lo que pagó ese cierre, que en un arrastre sobre un día ya congelado es la
diferencia con lo pagado y puede ser 0.

```
period_id       uuid fk periods      -- el cierre que la liquidó
assignment_id   uuid fk assignments
employee_id     uuid fk employees
date            date
bonus_task_id   uuid fk bonus_tasks
amount          int

unique (employee_id, date) where deleted_at is null
```

### afternoon_settlements

Append-only, escrita solo por `close_period`, con el mismo contrato que `bonus_task_settlements`:
una fila por persona y fecha, nunca dos, porque la tarde se paga una vez (sección 5e).

```
period_id       uuid fk periods      -- el cierre que la liquidó
assignment_id   uuid fk assignments
employee_id     uuid fk employees
date            date
amount          int                  -- >= 0

unique (employee_id, date) where deleted_at is null
```

### shift_settings

Una sola fila, como `attendance_settings`. Todos los miembros la leen, porque el supervisor pinta la
planilla con ella; solo el admin la escribe.

```
afternoon_color  text not null   -- '#rrggbb' en minúsculas, el mismo formato que bonus_tasks.color
```

### cap_overrides

Append-only. Registra la validación explícita del admin cuando un día se liquida por encima del
tope y el exceso **no se puede corregir** — el caso de arrastre de la sección 7. Sin esta tabla,
"el admin lo validó" es un clic que no deja rastro, y dentro de tres meses nadie puede explicar
por qué ese día se pagó de más.

```
period_id        uuid fk periods
date             date not null
approved_amount  int not null      -- el total del día que se aprobó pagar
daily_cap        int not null      -- el tope vigente ese día, congelado
approved_by      uuid fk auth.users
approved_at      timestamptz not null default now()
note             text
```

`daily_cap` se congela junto al monto por la misma razón que `settled_amount`: una fila leída en
dos años tiene que ser legible sin reconstruir qué vigencia de `bonus_settings` estaba activa.

### assignment_history

Append-only, poblada por trigger sobre `assignments` —no desde el código de aplicación, así no
depende de que alguien se acuerde de registrarlo.

```
assignment_id, date, employee_id
previous_position_id, new_position_id
previous_late, new_late                 -- null en filas anteriores al atraso
previous_late_notified, new_late_notified
previous_left_early, new_left_early     -- null en filas anteriores a estas marcas
previous_bonus_task_id, new_bonus_task_id
previous_shift, new_shift               -- null en filas anteriores al turno
changed_by, changed_at
source                                  -- 'MANUAL' una persona, 'WORKERA' el sistema (sección 5d)
acknowledged_at, acknowledged_by        -- ver "La lista de revisión", sección 7
```

El trigger registra **los tres movimientos**, no solo los cambios de puesto:

- Inserción: `previous_position_id` nulo.
- Cambio de puesto: ambos presentes.
- Borrado lógico (`deleted_at` pasa de nulo a no nulo): `new_position_id` nulo.
- Marca de atraso puesta o quitada: el mismo puesto en ambos lados y el atraso distinto.

Lo mismo para el aviso del atraso y para la salida temprana (`previous_late_notified`,
`new_late_notified`, `previous_left_early`, `new_left_early`, nulos en filas anteriores a esas
marcas), para la tarea con bono y para el turno.

Una escritura que no cambia ni el puesto ni una marca no deja fila: es el no-op silencioso de la
sección 10.

"Append-only" tiene una sola excepción, y es acotada: `acknowledged_at` y `acknowledged_by` se
pueden escribir una vez, y nada más de la fila se puede tocar.

### applied_operations

Soporta la idempotencia de la cola de escrituras (sección 10). Sin esta tabla, `opId` es una
promesa que no se puede cumplir.

```
op_id       uuid pk        -- generado en el cliente
applied_at  timestamptz not null default now()
applied_by  uuid fk auth.users
```

La escritura y la inserción del `op_id` ocurren en la **misma transacción**. Si el `op_id` ya
existe, la operación es un no-op y devuelve éxito. Un reenvío no produce efecto ni error.

No se purga (sección 12, decisión 5).

La única vía de escritura de la cola es la función `apply_assignment_operation(op_id, fecha,
trabajador, puesto, nota)`, que recibe el **estado completo** de una celda: un puesto, o ninguno
para vaciarla (borrado lógico). Corre con los permisos de quien llama, así que todas las policies
de `assignments` aplican. Si el valor no cambia, no reescribe la fila y el historial no registra
nada.

---

## 7. Cierres y pagos pendientes

El período de bonos **no es el mes calendario**: corre aproximadamente del 25 de un mes al 24
del siguiente. La fecha exacta la fija el contador externo (BBS) y RRHH la ingresa en la app. En
la práctica el 99% de los cierres son el mes en curso, así que la interfaz debe proponer eso por
defecto y dejar el rango libre como excepción, no al revés.

- **Hay un solo período abierto a la vez.** Al cerrar un período, la misma operación crea el
  siguiente: empieza el día después del término del que se cerró y termina, por defecto, el 24
  que corresponda.
- **La fecha de término se puede cambiar hasta que el período se cierre**, hacia adelante o hacia
  atrás, incluso a una fecha que ya pasó. Lo pueden hacer RRHH y el administrador. Mientras el
  período está abierto nada está pagado, así que mover la fecha no cambia ningún monto liquidado.
- **El inicio nunca cambia**: es el día siguiente al término del período anterior. Por eso solo se
  puede mover el término del último período abierto; mover uno que ya tiene sucesor abriría un
  hueco o un traslape.
- Cerrar sigue siendo exclusivo del administrador. Ver `docs/adr/0011`.

**No se bloquea la edición de días ya cerrados.** La regla del negocio es que a nadie se le
niega un pago porque a la empresa se le olvidó registrarlo; lo que no se pagó un mes se paga al
siguiente. Eso se modela con liquidación diferida:

- Cerrar el período P estampa `settled_in_period_id = P` y `settled_amount` en **todas** las
  asignaciones pagadas no liquidadas con fecha `<= P.end_date`, sin importar si caen antes
  de `P.start_date`. Pagada es la que el cálculo paga: la de un puesto bonificable en un día
  corriente, y la de cualquier puesto que no sea ausencia en un día de monto del día.
- Una asignación de un mes ya cerrado que se ingresa tarde queda sin estampar, y el cierre
  siguiente la recoge sola.
- El reporte del cierre separa dos subtotales: **días del período** y **arrastre de períodos
  anteriores**, para que RRHH pueda explicarle a un operario por qué le llegó distinto.
- `settled_amount` queda congelado. Si después cambian las tarifas o se corrige el día, lo ya
  pagado no se reescribe. Lo garantiza un trigger: una vez estampados, `settled_in_period_id` y
  `settled_amount` no cambian, ni siquiera para el `admin`.

### Los bonos del período al cerrar

- Cerrar el período P congela sus términos y escribe, por persona, una fila de producción y una de
  cumplimiento en `period_bonus_settlements`, y estampa cada asignación que contó.
- **Arrastre.** Un día hábil asistido de un período cerrado O que se ingresa tarde no tiene estampa,
  y el cierre siguiente lo recoge. Paga con los términos congelados de O: se recalcula el total de O
  con los días ya liquidados más los nuevos, y se paga la diferencia con lo ya liquidado, nunca
  menos de 0. Los incumplimientos y la amonestación son los congelados al cerrar O: lo que se marca
  después no descuenta, y aparece en la lista de revisión.
- Un período cerrado sin términos (anterior a estos bonos) nunca paga producción ni cumplimiento,
  ni siquiera como arrastre.
- La amonestación es del período al que pertenece el día: un arrastre de un período sin amonestación
  se paga aunque el período que cierra la tenga.
- Editar una asignación contada solo para estos bonos sigue abierto para RRHH; solo la estampa del
  bono de cardas la restringe al admin. El cambio aparece en la lista de revisión.

### Las tareas con bono al cerrar

- Cerrar el período P escribe una fila en `bonus_task_settlements` por cada tarea no pagada con fecha
  `<= P.end_date`, incluidas las de períodos anteriores.
- La base de datos rechaza el cierre si el plan no trae exactamente las tareas que se deben.
- El bono de cardas de quien tiene la tarea se liquida en 0, como el de un día incompleto, y eso
  bloquea la fila para el admin igual que cualquier día liquidado.

### El turno tarde al cerrar

- Cerrar el período P escribe una fila en `afternoon_settlements` por cada tarde no pagada con fecha
  `<= P.end_date`, incluidas las de períodos anteriores, salvo las que tienen tarea con bono, que se
  pagan como tarea.
- Las tardes que se deben salen de la vista `afternoon_owed_days`, con lo que la fecha ya había
  pagado. La base de datos rechaza el cierre, con el código `CG001`, si el plan no trae exactamente
  esas tardes.
- Dentro del cierre van en este orden: la línea, las tareas, las tardes y los bonos del período.
- Una tarde sobre un puesto que se paga sigue en la liquidación de la línea, en 0, como quien tiene
  una tarea, y eso bloquea la fila para el admin igual que cualquier día liquidado.
- Una tarde no paga en la línea de cardas ni en el monto del día. Lo que esas tablas ya habían
  congelado para esa fecha se descuenta del monto de tarde (sección 5e).

Editar una asignación ya liquidada queda restringido al rol `admin` vía RLS, y el cambio
aparece en una lista de revisión para RRHH.

### La compuerta de cierre

El período no se cierra mientras algún día que ese cierre vaya a liquidar tenga una **anomalía
corregible**: un puesto de tarifa con más de un ocupante. El admin la resuelve reasignando a la
persona sobrante o dejándola sin asignación, y recién ahí puede cerrar.

Cubre **todos** los días que el cierre va a liquidar, incluidos los de arrastre de períodos
anteriores. Son los que se están pagando ahora y es la última oportunidad de corregirlos.

Desde la etapa 2 de Workera (sección 5d), también detienen el cierre, en los días que correspondan a
esa etapa:

- Un **descuadre de asistencia**. Si no se puede corregir, un admin lo valida con motivo obligatorio,
  caso por caso.
- Una **falta automática** sin confirmar.
- Un día **sin lectura exitosa** de Workera.

La pantalla de cierre muestra lo que bloquea, con persona, fecha y motivo, y cuántas faltas automáticas
tiene cada persona.

Es el único punto de la app que se niega a seguir, y es deliberado: cerrar es un acto
administrativo que ocurre una docena de veces al año, no la carga diaria de datos. Cerrar ya
estaba restringido a `admin`, así que la compuerta cae sobre el único rol que además puede
arreglar lo que ella reporta. Ver `docs/adr/0006`.

### El exceso que la compuerta no puede arreglar

Un día que cerró bajo `EQUAL_SHARE` repartió el tope completo entre `n` personas y congeló sus
montos. Si después aparece una asignación tardía de ese mismo día, el arrastre la recoge y se
calcula con el `n` real —ahora mayor—, pero los montos ya congelados no se reescriben ni se
reclaman. El total verdadero de ese día queda sobre el tope y **no hay nada que corregir**: todas
las asignaciones son correctas y la plata ya salió.

En ese caso la app no bloquea, porque no habría cómo destrabarlo. Exige la **validación explícita
del admin**, que queda registrada en `cap_overrides`.

La razón de fondo no es aritmética: el trabajador hizo el trabajo, y el error de registro fue de
la empresa. Un error que la app no pudo evitar es lo único que justifica pasarse del tope. Ver
`docs/adr/0008`.

### La lista de revisión

No es una tabla nueva. Es una **vista**, y cubre dos casos:

1. Los cambios en `assignment_history` cuya asignación tiene `settled_in_period_id` no nulo y
   cuyo `changed_at` es posterior al `closed_at` de ese período.
2. Las asignaciones bonificables **nuevas** cuya fecha cae dentro de un período ya cerrado.

El segundo caso no es un cambio a una asignación liquidada sino el insert de una que no lo está,
así que la definición original lo dejaba fuera — y es justo el que puede voltear un día entero de
`POSITION_RATE` a `EQUAL_SHARE` después de haberlo pagado.

Como el historial registra inserciones, cambios y borrados lógicos (sección 6), los dos casos se
leen de la misma tabla y se expresan como una sola regla. Una fila de `assignment_history` es un
ítem de revisión cuando cumple **una** de estas condiciones:

- su asignación está liquidada y la fila es posterior al `closed_at` del período que la liquidó;
- su fecha cae dentro de un período cerrado, la fila es posterior al `closed_at` de ese período, y
  el puesto anterior o el nuevo es uno que ese día se paga (bonificable, o cualquier puesto de
  trabajo en un día de monto del día) o que cuenta para los bonos del período (un puesto de
  producción o de cumplimiento en un día hábil, o una Falta sin aviso), en un período con términos;
- su fecha cae dentro de un período cerrado con términos, la fila es posterior a su cierre, y cambia la
  marca de atraso, en cualquier día: un atraso es un incumplimiento también en sábado;
- su fecha cae dentro de un período cerrado, la fila es posterior a su cierre, y cambia el turno: la
  tarde se paga distinto que la mañana (sección 5e). Una fila sin turno anterior cuenta como mañana:
  agregar una mañana no es un ítem, pero agregar o borrar una tarde sí.

Los cambios de feriado o de monto del día de una fecha cerrada también son ítems de revisión: la
fila de `calendar_date_history` cuenta cuando es posterior al `closed_at` del período cerrado que
contiene la fecha. La vista `review_history` junta las dos tablas y dice en `kind` de cuál viene
cada fila.

La segunda forma cubre también un caso que ninguna de las dos listas originales nombraba: una
asignación no bonificable de un día cerrado que se cambia **a** un puesto bonificable. No estaba
liquidada, así que el primer caso no la ve, y no es un insert, así que el segundo tampoco.

```
Movimientos sobre días ya liquidados, no reconocidos aún por RRHH.
```

**Un ítem de revisión no es una anomalía**, aunque en pantalla se parezcan. La anomalía es estado
derivado: se recalcula, y corregir la asignación la hace desaparecer. El ítem de revisión es un
evento ya ocurrido que no se puede deshacer, y por eso se acusa recibo en vez de corregirse. Los
términos están fijados en `CONTEXT.md`.

Se agregan las columnas `acknowledged_at timestamptz null` y `acknowledged_by uuid null` en
`assignment_history` para marcarlos como revisados y sacarlos de la bandeja. Pueden hacerlo
`editor` y `admin`: la bandeja la trabaja RRHH. No hay descuentos
automáticos ni recálculo: la lista existe para que una persona decida qué hacer.

---

## 8. Pantallas

Diseño **web first**, adaptable a celular. El uso principal es desde el computador; el celular
tiene que funcionar bien, pero no manda el diseño.

### 8.0 Planilla del período

Es la pantalla de inicio: la vista general de la planilla que reemplaza, para que la transición
sea reconocible.

- **Estructura.** Una fila por persona y una columna por día del período. Cada celda muestra la
  **abreviatura** del puesto (`positions.abbreviation`). Abajo va el bono de la línea por día, y a
  la derecha el bono de cada persona en el período.
- **Colores.** Línea de cardas, Packing ACM, otros puestos y ausencias se distinguen por color. Un
  puesto repetido se pinta fuerte, y el día con aviso lleva una marca en el encabezado. Un día
  incompleto deja el puesto tal cual y agrega un ícono en la esquina de la celda: un reloj para el
  atraso y una flecha de salida para la salida temprana. Se marcan o se quitan desde la sección
  "Día incompleto" del panel de la celda, que solo aparece en puestos de trabajo. Desde la etapa 2 de
  Workera, esa sección muestra el dato leído en vez de los botones (sección 5d). Un descuadre de
  asistencia lleva un ícono rojo en la esquina: rojo es "hay que corregir", ámbar es "ocurrió algo".
  Una celda con una tarea que tiene color se pinta con el color de la tarea, con el texto en blanco
  o negro según cuál se lea mejor sobre ese fondo, y sus íconos siguen encima, del color del texto.
  La leyenda agrega cada tarea activa con color, con su nombre (sección 5c). Un puesto repetido
  sigue pintándose fuerte: quien tiene una tarea nunca cuenta como ocupante repetido, así que las
  dos pinturas no coinciden. Una celda de tarde se pinta con el color del turno tarde, salvo que
  tenga una tarea con color, que gana (sección 5e). La leyenda agrega el turno tarde.
- **Panel lateral.** Tocar un día abre su resumen, el mismo de la sección 8.2. Tocar una celda abre
  el puesto, el bono de ese día, la nota y el historial. Los puestos se eligen ahí con botones
  agrupados, nunca escribiendo en la celda. Esos botones asignan en la mañana. Debajo va la sección
  "Turno tarde", plegada, con los mismos botones, que asignan en la tarde. Se abre sola si la celda
  ya es de tarde. Está plegada porque casi todas las asignaciones son de mañana, y ese camino no debe
  tener más ruido. Solo ofrece puestos de trabajo: las ausencias y «Vaciar» quedan arriba, porque una
  ausencia no tiene turno. El desglose bajo la fila de cada persona suma una línea "Tarde".
- **Copiar columna.** El resumen del día ofrece copiar los puestos del último día
  anterior que tenga registros, cada uno con su turno. Solo llena celdas vacías: lo ya registrado no
  se toca.
- **Asignar por rango.** Para licencias, vacaciones o un puesto fijo: una persona, un puesto y un rango de fechas (todos los días, de lunes a viernes o de lunes a sábado). Se abre
  con el botón «Asignar por rango» o desde el panel de una celda, que deja puestos la persona y la
  fecha de inicio. Lleva la misma sección "Turno tarde" plegada que el panel de la celda. Reemplaza
  lo que haya en esos días:
  - Un día que ya tiene ese puesto queda igual, con sus marcas. Solo cambia su nota si se escribe
    una nueva.
  - Un día reemplazado pierde las marcas de día incompleto, que eran del puesto anterior. Su nota se
    mantiene, salvo que se escriba una nueva.
  - Cambiar solo el turno también reemplaza el día: pierde sus marcas y su tarea, y «Deshacer» las
    devuelve. Si el puesto del rango es una ausencia, cuenta como mañana.
  - Un día ya pagado se salta para quien no puede cambiarlo, y el resto se asigna igual. El
    administrador lo reemplaza, como haría con una celda, pero un rango nunca lo vacía: se perdería
    el registro de lo pagado y «Deshacer» no podría devolverlo.
  - Los días después del último período también se pueden asignar.
  Antes de guardar, el panel dice día por día qué se reemplaza, qué se llena y qué queda igual, y lo
  marca en la planilla. Se guarda completo o no se guarda. Después ofrece «Deshacer», que devuelve
  cada día a como estaba.
- **Fecha de cierre.** Desde la planilla, RRHH cambia la fecha de término del período abierto. Ver
  sección 7.
- **Panel de la persona.** Tocar el nombre abre el panel de la persona: sus bonos del período hasta
  ahora, separados en bono de cardas, bono día no hábil, producción y cumplimiento, con los dos
  últimos rotulados como estimados hasta el cierre, y los incumplimientos. Mientras el período está
  abierto, RRHH y el admin marcan ahí la amonestación del período, con una nota. El nombre de una persona amonestada
  lleva una marca. El supervisor no ve montos ni amonestaciones.
- **Feriados.** Domingos y feriados van sombreados. El resumen del día deja a RRHH
  marcar el feriado y fijar el monto del día para esa fecha. Si la fecha ya está en un período
  cerrado, el cambio queda como ítem de revisión. Una fecha con monto del día fijado lleva una
  marca en su encabezado, porque ese monto reemplaza al de las tarifas; el supervisor no la ve.
- **Celular.** Muestra la misma planilla una semana a la vez, con flechas para pasar de semana, y el
  panel sube desde abajo. La lógica y la edición son idénticas; solo cambia la presentación.
- **Días sin período.** Después de que termina el último período y antes de que se cierre, la
  planilla muestra los días siguientes con el rango que tendrá el período que el cierre va a
  crear.
- Abre lista para editar, igual que la vista del día.

### 8.1 Vista del día

- Selector de fecha con acceso rápido a hoy y ayer, y navegación libre a cualquier fecha pasada
  para completar registros olvidados.
- Grilla de personas activas con su puesto del día. En celular colapsa a lista vertical.
- **Abre lista para editar.** Elegir un puesto en la grilla lo guarda. No hay un modo lectura
  que desbloquear: lo que protege los pagos es que cada cambio queda en el historial, que un día
  pagado solo lo cambia el admin y que la compuerta de cierre detiene un período con anomalías.
  Ver `docs/adr/0017`.
- Permite navegar meses anteriores, ver el resumen del día, abrir el detalle de cada persona y
  consultar el historial de cambios.
- Las celdas modificadas quedan marcadas. Al abrir una se ve su historial: quién, cuándo, de
  qué a qué.

### 8.2 Resumen del día

Visible al guardar y en cualquier momento desde la vista del día. **Sin alertas ni advertencias
bloqueantes.** La responsabilidad de no equivocarse es del usuario; el rol de la app es hacer
visible lo que pasó, no retar.

Muestra:

- Qué esquema quedó activo y **por qué**: "Reparto igualitario — hay 2 personas en Packing ACM.
  Todos los puestos de la línea ganan $2.500."
- Quiénes cobran y cuánto cada uno. Quien trabajó en la tarde aparece en la línea como "Turno tarde,
  $0", y las tardes van aparte, con cuántas son y su total.
- El total del día.

Y marca estas situaciones, de forma pasiva y sin impedir nada:

- **Total sobre el tope diario.** "Total del día: $19.000 — sobre el tope de $15.000."
- **Puesto de tarifa con más de un ocupante, bajo `POSITION_RATE`.** "Rieter tiene 2 personas —
  afecta el monto del día."
- **Puesto de tarifa con más de un ocupante, bajo `EQUAL_SHARE`.** "Rieter tiene 2 personas — hoy
  no afecta el monto." Más callado, porque hoy no cuesta plata; se marca igual porque mañana
  puede costarla, en cuanto alguien borre la asignación que dispara el esquema.

Todas son casi siempre errores de tipeo, y todas se corrigen cambiando la asignación. La app no
adivina cuál de las dos personas sobra.

### 8.2.1 La lista de días con avisos

El resumen solo marca el día que estás mirando. Si el supervisor se equivoca un martes y nadie
vuelve a abrir ese martes, el error sobrevive intacto hasta el cierre — tres semanas después.

Por eso hay una **lista de días con avisos**, alcanzable desde la vista del día: fecha, motivo y
un enlace para ir a corregir. No notifica, no interrumpe y no bloquea; solo acorta la distancia
entre el error y la persona que lo puede arreglar. Un día sale de la lista cuando deja de tener
la anomalía, no cuando alguien la marca como vista — acusar recibo de un error que sigue ahí es
una forma de esconderlo.

La compuerta de cierre (sección 7) es la red de seguridad de esta lista, no su reemplazo.

### 8.3 Reporte del cierre

- Por defecto propone el cierre del mes en curso; el rango se puede ajustar.
- **Resumen:** trabajador, RUT, bono cardas, bono día no hábil, bono de producción, bono de
  cumplimiento, tareas con bono, bono de tarde y total. Cada bono incluye su arrastre.
- **Detalle**, para RRHH: por persona, los días del bono de cardas y del día no hábil (puesto,
  esquema, monto, arrastre), y por bono del período los días, el divisor, los incumplimientos, la
  amonestación y la parte que es arrastre. Las tareas con bono y el turno tarde tienen cada uno su
  tabla: fecha, puesto o tarea, monto y arrastre.
- Exportación a XLSX y CSV con las columnas del Resumen y nada más: es lo que necesita contabilidad.

### 8.4 Administración

Solo `admin`, que incluye a RRHH (`docs/adr/0019`): personas, catálogo de puestos (con las marcas de producción, cumplimiento e
incumplimiento), tarifas y montos de los bonos del período (nueva vigencia), períodos e historial
completo, el catálogo de tareas con bono, con su color en la planilla (sección 5c), y la pestaña
**Turno tarde** (sección 5e): fija el primer monto de tarde y el color. Después, el monto cambia en
Tarifas, como cualquier tarifa, con una vigencia nueva.

La sección **Sincronización** reúne lo de Workera: estado de la última lectura, relectura por rango de
fechas, mapeo de trabajadores, tolerancia y fechas de inicio de cada etapa (sección 5d).

La **bandeja de revisión** no está acá: la trabaja RRHH. Es visible para
todos, como todo lo demás, y `editor` y `admin` pueden acusar recibo de sus ítems.

---

## 9. Autenticación

- **Nombre de usuario + PIN numérico de 6 dígitos.** Nada de correo como identificador visible.
  El usuario es el primer nombre en minúscula. Internamente se mapea a un correo sintético
  `usuario@cga.local` para trabajar con Supabase Auth. Son 6 y no 4 porque Supabase trata el PIN
  como contraseña y su mínimo por defecto es 6 caracteres; bajarlo sería tocar la configuración
  del proyecto para ahorrar dos dígitos.
- **Sin bloqueo por intentos fallidos.** Son cuatro usuarios en una planta y un supervisor
  bloqueado a las 6 de la mañana no tiene a quién pedirle el desbloqueo: el remedio sale más caro
  que la enfermedad. El rate limiting que Supabase ya trae alcanza para el riesgo real, que es
  bajo con usuarios sintéticos `@cga.local` que no existen fuera de la planta.
- **Sin OTP.** Requiere mail o señal disponible justo al entrar, que es lo que no se puede
  asumir en planta.
- Sesión persistente larga con refresh automático. En el uso diario nadie debería tener que
  autenticarse.
- **RLS activo en todas las tablas, sin excepción.** Los cuatro usuarios leen todo; la
  diferencia de permisos está en escritura y en administración, y se expresa consultando
  `profiles.role`.

Esto último no es opcional. La `anon key` de Supabase es pública por diseño y este repositorio
también lo es: RLS es el único control de acceso real. Una tabla sin policy es una tabla que
cualquiera puede leer desde internet.

---

## 10. Conexión intermitente

Sin réplica local de la base. La app trabaja online contra Supabase y lo único que persiste
localmente es la cola de escrituras pendientes.

- Cada edición genera una operación con `opId` propio (uuid generado en el cliente), guardada
  en IndexedDB.
- Se envía de inmediato si hay conexión; si no, queda en cola y se reintenta al recuperarla.
- `opId` es clave de idempotencia en el servidor, respaldada por la tabla `applied_operations`:
  reenviar la misma operación no produce efecto ni error.
- Estado visible en lenguaje simple: "Sin conexión — 12 cambios guardados en este dispositivo",
  "Enviando cambios…", "Todo guardado".
- Si dos dispositivos mandan **el mismo valor** para la misma celda, es un no-op silencioso: no
  se registra cambio ni se muestra advertencia. Es el caso común y esperado.
- Si mandan valores **distintos**, gana el último y queda constancia en el historial. Nunca
  sobreescribir sin dejar rastro.
- **Asignar por rango necesita señal.** No pasa por la cola: la vista previa lee la base y el
  rango se guarda completo en una sola llamada, o no se guarda. Sin conexión, el panel lo dice y no
  guarda nada. «Deshacer» sí pasa por la cola, una celda por día. Ver `docs/adr/0015`.

---

## 11. Datos iniciales

Sin migración. Se siembra el catálogo y se registra desde el día uno.

**Puestos bonificables:** Rieter, ACM, Encajador ACM, Alimentador Rieter, Packing ACM.

**Puestos de trabajo no bonificables:** Absorbente, Aseo, Bodega, Carda Coil, Carda Vieja,
Copos, Encajador Falus, Falu A1 Maxi, Falu A2 Maxi, Falu N1, Falu N2, Mantención, Packing,
Prensado, Supervisor.

**Puestos de ausencia:** Falta con aviso, Falta sin aviso, Licencia, Vacaciones. `Falta`, la
original, sigue en el catálogo como puesto retirado (sección 6).

El catálogo va en una **migración**, no en el seed: `db push` no ejecuta el seed en producción, y
sin catálogo la app no sirve. No es información sensible.

**Se descartan del catálogo actual:** `bodega` en minúscula (duplicado de `Bodega`) y
`eliminado` (para eso está `active = false` en la persona).

**Personas y tarifas.** El seed lee un archivo local que **no se versiona** (`seed/*.local.*`,
ver `.gitignore`). Se llama, por ejemplo, `seed/10_people.local.sql`: se carga antes que
`seed/20_example.sql`, y el ejemplo solo inserta en tablas vacías, así que con el archivo local
presente no hace nada. Contiene los nombres, los RUT y los montos reales. El repositorio incluye
solo un archivo de ejemplo con datos ficticios para que cualquiera pueda levantar el proyecto.

---

## 12. Decisiones que estaban abiertas

Las cinco se cerraron el 2026-08-20. Se dejan acá con su resolución en vez de borrarlas: el valor
está en el rastro, y la pregunta explica por qué la respuesta es la que es.

| # | Pregunta | Resolución |
|---|---|---|
| 1 | ¿La marca de puesto duplicado aplica también bajo `EQUAL_SHARE`, donde es inocua para el monto? | **Sí, pero más callada.** El esquema es derivado: el duplicado inofensivo de hoy se vuelve caro si alguien borra la asignación que dispara `EQUAL_SHARE`. Sección 5. |
| 2 | ¿Qué pasa si se corrige una asignación **hacia abajo** después de cerrar? | **La app no hace nada automático** y no es su decisión. Queda como ítem de revisión y una persona resuelve. No hay descuento ni recálculo; `settled_amount` no se reescribe nunca. |
| 3 | ¿Largo del PIN? ¿Bloqueo por intentos? | **6 dígitos, sin bloqueo.** Sección 9. |
| 4 | ¿La bandeja de revisión notifica, o se consulta a demanda? | **A demanda.** Mismo criterio que la lista de días con avisos: nada interrumpe, todo está a un clic. Con cuatro usuarios que se ven la cara todos los días, una notificación es ruido. |
| 5 | ¿Se purga `applied_operations`? | **No.** Cuatro usuarios generan del orden de miles de filas al año en una tabla de dos columnas útiles; Postgres no la va a sentir. Construir un job programado para eso es trabajo que no compra nada, y si algún día molesta el umbral se elige con datos reales. |

Lo que salió de esta sesión y era demasiado grande para una fila está en `docs/adr/0006`, `0007`
y `0008`. El vocabulario que se fijó está en `CONTEXT.md`.
