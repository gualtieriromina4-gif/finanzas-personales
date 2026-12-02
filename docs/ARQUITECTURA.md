# Arquitectura — App de Finanzas Personales

Estado: **aprobada** (29/11/2026). E0–E16 aprobadas (con E13 se completó el plan original); E17 construida, pendiente de aprobación. Etapas extra: E14 Seguridad y puesta a punto, E15 Ordenar movimientos, E16 Combinar backups, E17 Carga automática. Plan reordenado el 29/11/2026 al sumar el Asesor Financiero (ver `modulo-asesor-financiero.md`) y adelantar la importación de extractos.

---

## 1. Decisiones técnicas principales

| Tema | Decisión | Por qué |
|---|---|---|
| Tipo de app | **PWA** (app web progresiva) estática: HTML + CSS + JS, sin backend | Funciona offline, se instala como app en PC y celular, y cubre el futuro "app móvil" sin rehacer nada |
| Lenguaje | **TypeScript** compilado a JS con **Vite** | Los tipos evitan que un módulo nuevo rompa otro; el resultado es una carpeta estática |
| UI | **Lit** (componentes web estándar, muy liviano) | Basado en estándares del navegador: no envejece como los frameworks grandes |
| Almacenamiento | **IndexedDB** vía **Dexie**, detrás de una capa de repositorios | Cambiar a SQLite en el futuro = escribir un adaptador nuevo, sin tocar módulos |
| Librerías | Chart.js (gráficos), pdf.js (PDF), SheetJS (Excel), PapaParse (CSV) | Todas empaquetadas localmente, sin CDN |
| Dinero | Enteros en **centavos**, nunca decimales | Evita errores de redondeo |
| Monedas | Moneda por cuenta (ARS, USD); tabla de cotizaciones por fecha y tipo (oficial, MEP, blue) | Valorizar patrimonio y dólares en pesos a la fecha que elijas |
| Hosting | GitHub Pages (solo entrega archivos; los datos nunca salen del navegador) | Gratis, con versión e historial del código |

---

## 2. Modelo contable: libro mayor de partida doble simplificada

Todo es un **movimiento** con líneas que suman cero. Saldos, patrimonio y conciliaciones salen solos y siempre cuadran.

Tipos de cuenta:
- **Activo líquido**: bancos, billeteras (Mercado Pago, Ualá, Naranja X), efectivo, caja en USD.
- **Activo inversión**: IOL, plazos fijos, FCI.
- **Activo bien**: auto, moto, lote (con valuaciones periódicas).
- **Pasivo**: tarjetas, préstamos.
- **Ingresos / Gastos**: las categorías (jerárquicas: Hogar › Servicios › Edemsa).

Ejemplos:
- Súper con débito Galicia → Gasto Supermercado / Galicia.
- Pago del resumen Visa → Pasivo Visa / Galicia (transferencia, no gasto).
- Transferencia Galicia → Mercado Pago → entre dos activos.
- Nueva valuación del auto → ajuste de valuación (afecta patrimonio, no gastos).

**Cuotas (prorrateo, confirmado):** la compra crea un "plan de cuotas"; cada cuota se imputa como gasto en el mes de su resumen. Las cuotas futuras se muestran como **pasivo comprometido** en el patrimonio.

---

## 3. Real, previsto y simulado

- **Real**: ocurrió y está confirmado.
- **Previsto**: lo generó una regla (sueldo, alquiler, cuota). Se confirma con un toque cuando ocurre, ajustando el importe si cambió.
- **Simulado**: vive solo dentro de un escenario del simulador. Nunca se mezcla con lo real.

### Motor de reglas (gastos fijos e ingresos)
Una regla = plantilla + recurrencia + ajustes + vigencia.

- **Recurrencia**: día fijo, N° día hábil (de este mes o del siguiente), cada N meses, anual, fechas puntuales.
- **Ajustes**: monto fijo, % fijo, o **índice** (ICL, IPC, CER, UVA) cada N meses desde una fecha base. Valores reales cargados cuando salen; para el futuro, supuesto de inflación mensual.
- **Vigencia**: inicio, fin o cantidad de meses, con aviso antes del vencimiento.
- **Cambios futuros**: versiones con fecha ("desde marzo 2027 el sueldo es X") sin perder lo anterior.

Ejemplo alquiler: inicio 02/2025, $240.000, ICL cada 4 meses, garantía anual, 28 meses → último mes mayo 2027.

Ejemplo sueldos: sueldo de noviembre → se cobra el 4° día hábil de diciembre. Requiere **calendario de feriados** (nacionales + Mendoza), precargado y editable.

Aguinaldo: regla en junio y diciembre; por defecto 50% del sueldo, o fijo; fecha configurable.

Las ocurrencias previstas se generan a demanda hasta el horizonte (24 meses por defecto).

---

## 4. Proyección, "disponible hoy" y capacidad de compra

- **Saldo proyectado diario** = saldos líquidos reales + previstos por fecha; agregado por mes para la vista mensual.
- **Dinero disponible hoy** = liquidez − compromisos hasta el próximo cobro − presupuesto variable restante − aporte a objetivos − colchón mínimo. Desglosado.
- **Capacidad real de compra** = lo que podés gastar hoy sin que en **ningún día** de los próximos 12 meses el saldo proyectado baje del colchón mínimo.
- **Inflación**: supuesto mensual configurable, siempre visible; opción "en pesos de hoy".

---

## 5. Historial inmutable

- Nada se borra físicamente: borrado lógico + **log de auditoría** (qué cambió, cuándo, valor anterior y nuevo).
- **Cierre mensual automático**: foto de saldos y patrimonio cada mes.

---

## 6. Capas y módulos

```
src/
  app/          shell, router, registro de módulos, plan de etapas
  core/         lógica pura: dinero, fechas, eventos, ids (luego: recurrencia, proyección, libro mayor)
  data/         base (Dexie), esquema versionado, repositorios, auditoría, backup
  ui/           sistema de diseño: tokens, estilos, íconos, diálogos
  modules/
    dashboard/  settings/  (E0)
    accounts/ transactions/ rules/ cards/ installments/ budgets/ net-worth/
    goals/ cashflow/ reports/ health/ simulator/ documents/ search/ importers/
```

Reglas:
1. La UI nunca toca la base: habla con servicios / `Repository`.
2. `core/` no depende de nada.
3. Los módulos se comunican por servicios y eventos.
4. **Registro de módulos**: cada módulo declara rutas, menú, widgets del dashboard, alertas y búsqueda. Agregar uno no modifica los existentes.
5. Esquema: cada etapa **agrega** una versión al final de `src/data/schema.ts`; nunca se edita una existente.

---

## 7. Entidades principales

Cuenta · Categoría · Comercio · Movimiento (+ líneas) · Regla (+ versiones) · Tarjeta · Resumen · Plan de cuotas · Presupuesto · Bien (+ valuaciones) · Objetivo · Índice · Cotización · Feriado · Adjunto · Log de auditoría · Cierre mensual · Configuración.

Campos comunes: `id` (UUID), `createdAt`, `updatedAt`, `deletedAt`, `rev`. Listo para sincronizar o migrar a SQLite (esquema relacional, 1 tabla = 1 tabla SQL).

---

## 8. Importación y conciliación

- **CSV / Excel**: asistente de mapeo, plantillas por banco, detección de duplicados.
- **PDF de tarjetas**: pdf.js + **parser por banco** (requiere PDFs de muestra). Escaneados → OCR futuro.
- **Conciliación**: importe + fecha (±3 días) + similitud de comercio → conciliados, faltantes, duplicados, sobrantes, diferencias.
- **Gmail, bancos, OCR (futuro)**: importadores nuevos sobre el mismo circuito.

---

## 9. Riesgos y mitigación

- **El navegador puede borrar IndexedDB**: almacenamiento persistente, recordatorio de backup, export completo.
- **Datos por dispositivo**: PC y celular independientes hasta la sincronización; se pasan con backup.
- **Privacidad**: datos sin cifrar en el navegador; luego PIN y backup cifrado.
- **Parsers de PDF frágiles**: cada banco aislado en su propio parser.

---

## 10. Plan de desarrollo por etapas (reordenado 29/11/2026)

| Etapa | Contenido |
|---|---|
| E0 Base | Estructura, diseño, navegación, base de datos, migraciones, configuración, backup |
| E1 Cuentas y movimientos | Cuentas, categorías, monedas y cotizaciones, gastos/ingresos manuales, transferencias |
| E2 Reglas | Feriados, sueldos y aguinaldo, gastos fijos, índices (alquiler ICL) |
| E3 Tarjetas y cuotas | Tarjetas, cuotas, cancelación anticipada, resúmenes, pago de tarjeta |
| E4 Flujo de fondos | Proyección diaria y mensual, disponible hoy, capacidad de compra, "¿puedo comprar?" |
| E5 Patrimonio e inversiones | Bienes y valuaciones, inversiones por instrumento, préstamos con tasa, objetivos, cierres mensuales |
| E6 Asesor financiero | Perfil, datos de mercado automáticos, diagnóstico, asignación por capas, recomendaciones explicadas |
| E7 Simulador de estrategias | Estrategias a 1/3/5 años, escenarios, nominal / pesos de hoy / USD |
| E8 Importación CSV/Excel | Extractos del banco: asistente de mapeo y duplicados (adelantada a pedido) |
| E9 Dashboard completo | Panel principal e indicadores |
| E10 Presupuestos | Por categoría, con semáforo |
| E11 Documentos y buscador | Adjuntos y búsqueda global |
| E12 PDF y conciliación | Parsers por banco, inconsistencias, tarjetas en USD |
| E13 Informes y salud financiera | Gráficos e indicadores |
| E14 Seguridad y puesta a punto | PIN, backup cifrado y automático, primeros pasos (extra) |
| E15 Ordenar movimientos | Recategorizar en lote, reglas automáticas por comercio (extra) |
| E16 Combinar backups | Pasar datos entre PC y celular sin perder lo de ninguno (extra) |
| E17 Carga automática | Todos los resúmenes de una vez, sin pasos manuales; inicio y menú simples (extra) |

## 11. Decisiones tomadas

1. **Dispositivos:** PC y celular. App instalable en ambos; datos entre dispositivos vía backup hasta que exista sincronización.
2. **Código:** repositorio GitHub `finanzas-personales`, publicación automática en GitHub Pages.
3. **Cuotas:** prorrateo por mes de resumen; cuotas futuras como pasivo comprometido.
4. **Sincronización (01/12/2026):** por ahora no; Romi pasa backups a mano entre la PC y el celular. Se suma la opción de combinarlos (E16).

## 12. Estado de avance

| Etapa | Estado |
|---|---|
| E0 Base | Aprobada y publicada |
| E1 Cuentas y movimientos | Aprobada y publicada |
| E2 Reglas recurrentes | Aprobada y publicada |
| E3 Tarjetas y cuotas | Aprobada y publicada |
| E4 Flujo de fondos | Aprobada y publicada |
| E5 Patrimonio, inversiones, préstamos y objetivos | Aprobada y publicada |
| E6 Asesor financiero y datos de mercado | Aprobada y publicada |
| E7 Simulador de estrategias | Aprobada y publicada |
| E8 Importar extractos CSV/Excel | Aprobada y publicada |
| E9 Dashboard completo | Aprobada y publicada |
| E10 Presupuestos | Aprobada y publicada |
| E11 Documentos y buscador | Aprobada y publicada |
| E12 PDF y conciliación | Aprobada y publicada |
| E13 Informes y salud financiera | Aprobada y publicada |
| E14 Seguridad y puesta a punto | Aprobada y publicada |
| E15 Ordenar movimientos | Aprobada y publicada |
| E16 Combinar backups | Aprobada y publicada |
| E17 Carga automática e inicio simple | Construida (174 tests OK), pendiente de aprobación |

App publicada: https://gualtieriromina4-gif.github.io/finanzas-personales/
Repositorio: https://github.com/gualtieriromina4-gif/finanzas-personales

### Notas de implementación E1
- Esquema v2: tablas `accounts`, `categories`, `transactions`, `postings` (líneas del asiento), `exchangeRates`.
- Saldo inicial de cada cuenta guardado en la cuenta (en pasivos: deuda positiva); el resto sale de las líneas.
- Gastos con tarjeta ya se pueden cargar contra una cuenta "Tarjeta de crédito" (pasivo). Cierre, vencimiento y cuotas llegan en E3.
- Categorías sugeridas creadas automáticamente la primera vez; se archivan, no se borran.
- Valuación de USD con la cotización más reciente del tipo elegido (MEP por defecto).

### Notas de implementación E2
- Esquema v3: `rules`, `occurrences` (solo las confirmadas/omitidas; las pendientes se calculan), `holidays`.
- Motor puro en `src/core/schedule.ts`: día fijo (con corrimiento a hábil) o N° día hábil; mensual, cada N meses o meses puntuales; vigencia desde/hasta.
- Importes: fijo, % cada N meses, índice cada N meses (estimado a futuro con la inflación supuesta), proporción de otra regla (aguinaldo) y garantía (diferencia entre el alquiler nuevo y el depósito vigente).
- Confirmar un previsto crea el movimiento real (origen `rule`) en una sola transacción; si el importe cambió, puede pasar a ser la nueva base. Deshacer elimina el movimiento (queda en el historial).
- Plantillas de reglas (JSON) que se importan sumando, resolviendo cuentas y categorías por nombre. Los datos personales viajan en el archivo, nunca en el código.
- Feriados 2026 (dic) y 2027 precargados y editables; aviso en noviembre si falta el año siguiente.
- Los eventos de la app se entregan en el ciclo siguiente para no interferir con transacciones abiertas.

### Supuestos a confirmar con Romi (E2)
- Alquiler: se paga el día 10 desde Galicia.
- Aguinaldo: 18 de junio y 18 de diciembre; el de la pareja, solo sobre la parte bancaria.
- Garantía: falta el depósito vigente (alquiler de feb-2026).

### Notas de implementación E3
- Esquema v4: `cards` (datos de la tarjeta, vinculada a una cuenta pasivo), `installmentPlans`, índice `sourceRef` en `transactions`.
- Lógica pura en `src/core/cards.ts`: el resumen se identifica por el mes de cierre; cierre en hábil anterior, vencimiento en hábil siguiente; fechas reales por resumen editables.
- Cuotas: cada cuota se registra como gasto cuando cierra su resumen (la 1 desde la fecha de compra). Idempotente por `sourceRef` = `plan:<id>:r<rev>:<n>`; editar el plan regenera con un rev nuevo. Cancelación anticipada = una línea por el importe pagado.
- Disponible = límite − deuda − cuotas futuras (como lo calculan los bancos).
- Flujos esperados (`FlowProvider` en el registro): la Agenda ya no depende de un módulo; reglas y tarjetas aportan sus flujos. Base del flujo de fondos (E4).
- Pago de tarjeta = transferencia desde una cuenta a la tarjeta. Pago parcial: el resto queda como deuda del próximo resumen.
- Tarjetas en dólares: desde E12 (ver notas de E12).

### Notas de implementación E4
- Lógica pura en `src/core/projection.ts`; servicio en `modules/cashflow`.
- Liquidez = cuentas "Disponible" en pesos. Los USD se informan aparte (no se suman a la proyección en pesos).
- Flujos: todos los `FlowProvider` pendientes o vencidos (los vencidos se aplican hoy). Se excluyen flujos de cuentas de inversión o bienes. Las reglas cargadas a una tarjeta se proyectan como egreso en su fecha (aproximación).
- Gasto variable: promedio de los últimos 3 meses completos de gastos manuales/importados en pesos (sin reglas ni cuotas), o importe manual en Ajustes. Se reparte por día sin error de redondeo mensual.
- Disponible hoy = liquidez − vencimientos hasta el próximo cobro − gasto variable hasta ese día − colchón.
- Capacidad de compra = mínimo del saldo proyectado en 12 meses − colchón.
- "¿Puedo comprar?" simula flujos extra sin guardar nada. Vista en pesos de hoy con la inflación supuesta.
- Auditoría: secuencia creciente (`seq`) para ordenar cambios del mismo milisegundo.

### Notas de implementación E5
- Esquema v5: `valuations`, `snapshots` (cierres mensuales inmutables), `loans`, `goals`. Las cuentas suman `instrument` opcional (clase, TNA, tope, datos de plazo fijo).
- Catálogo de instrumentos como datos (`src/core/instruments.ts`): liquidez, riesgo 1–5, horizonte mínimo y explicación. Lo usará el asesor.
- Valor de inversiones y bienes = última valuación + movimientos posteriores; plazo fijo = capital + interés devengado.
- Patrimonio neto = activos − (deudas + cuotas de tarjeta a vencer). Cierres mensuales automáticos desde el primer saldo cargado.
- Plazo fijo: constitución = transferencia a cuenta "Plazo fijo"; el vencimiento es un flujo esperado (Agenda y flujo de fondos). Al confirmarlo vuelve el capital, el interés es ingreso y la cuenta se archiva.
- Préstamos: sistema francés o alemán, gastos por cuota, cuotas ya pagadas. Cada cuota es un flujo esperado; pagarla registra el capital como transferencia (baja la deuda) y el interés como gasto financiero.
- Objetivos: ahorro (cuentas destinadas + monto fuera de la app), fondo de emergencia (sugerencia de 3 o 6 meses de egresos proyectados) y cancelar deuda (avance según capital cancelado). Se juzgan contra el ahorro mensual proyectado.

### Notas de implementación E6
- Esquema v6: `marketData` (un registro por fuente con dato, fecha, origen y último error).
- Datos de mercado automáticos, sin clave y sin enviar datos personales: DolarAPI (oficial, MEP, blue, tarjeta → se guardan en Cotizaciones), ArgentinaDatos (inflación INDEC, TNA de plazo fijo por banco del BCRA, FCI money market "Mercado Fondo" a partir de la variación de cuotaparte). Se actualizan al abrir la app si pasaron más de 6 h; si una fuente falla se conserva el último dato y se muestra el error. Nuevas fuentes = nuevos `MarketSource`.
- Inflación para proyectar: automática (promedio de 3 meses) o manual. Banco de referencia para plazo fijo elegible (por defecto, el mejor de los bancos grandes).
- Motor del asesor en `src/core/advisor/` (puro, testeable): perfiles y cuestionario como datos, capas (operativa, emergencia, deudas caras, objetivos < 12 meses, largo plazo), diagnóstico e indicadores, reglas como plugins (`registerRule`). Cada recomendación trae prioridad, qué hacer, por qué, datos usados y conceptos del glosario.
- "Libre en 60 días" = mínimo entre el saldo mínimo proyectado a 60 días y el disponible menos los pagos de 15 días, menos el colchón.
- `src/modules/advisor/service.ts` arma la situación real desde flujo de fondos, patrimonio, préstamos, objetivos y cuentas. El asesor nunca ejecuta operaciones.
- Ualá, Naranja X y remuneradas no publican tasa en fuente abierta: se usa la TNA cargada en la cuenta.

### Notas de implementación E7
- Motor puro en `src/core/simulator.ts`: estrategia = reparto % por clase de instrumento, aplicado al capital inicial y a cada aporte. Simulación mensual a 60 meses.
- Rendimientos por instrumento derivados de los supuestos (inflación, devaluación, TNA de plazo fijo y money market, renta variable en USD). Plazo fijo UVA y bonos CER = inflación + tasa real; dólar = devaluación; CEDEARs = devaluación + rendimiento en USD.
- Tres escenarios como datos: Crisis (inflación ×1,6, devaluación ×3, tasas acompañan 50%, bolsa −18 pts), Base y Calma (inflación ×0,55, devaluación ×0,5).
- Resultado en pesos nominales, pesos de hoy y dólares (MEP proyectado). Sensibilidad a la devaluación (×0,5 a ×3).
- Capital inicial por defecto = "lo que podés invertir hoy" del asesor; aportes = variación mensual del flujo de fondos proyectado (los meses negativos retiran), después se ajusta por inflación.
- Estrategias base + sugerida por perfil + propias (guardadas en Ajustes, `customStrategies`). Sin impuestos ni comisiones.

### Notas de implementación E8
- Esquema v7: `importProfiles` (formato recordado por firma de encabezado y cuenta) e `importBatches` (lotes importados, para deshacer).
- Lectura en el dispositivo (nada se sube): CSV/TXT con detección de separador y codificación (UTF-8 o Windows-1252), Excel .xlsx (`read-excel-file`) y los ".xls" que en realidad son tablas HTML. El .xls binario viejo y el PDF se rechazan con instrucciones. Las librerías se cargan solo al importar.
- Lógica pura en `src/core/importing.ts`: encabezado y columnas automáticas (fecha, descripción, importe con signo o débito/crédito, saldo, referencia), fechas dd/mm/aaaa, mm/dd, aaaa-mm-dd, fechas y números de Excel, importes argentinos ("1.234,56", "(1.234,56)", "1.234,56-").
- Duplicados: huella por fecha + importe + descripción normalizada + n° de repetición (dos cafés iguales el mismo día son dos movimientos). "Ya importado" si la huella existe; "posible duplicado" si hay un movimiento no importado con el mismo importe en ±3 días (carga manual o regla). Ambos se omiten por defecto.
- Movimientos anteriores al saldo inicial: omitidos por defecto; si se incluyen, el saldo inicial se corre para que el saldo de hoy no cambie (reversible al deshacer).
- Categorías sugeridas: primero por tu historial (descripción exacta o palabras clave del comercio), después por palabras clave (datos en `KEYWORD_CATEGORIES`). Elegir una categoría la aplica a las filas parecidas. Transferencias a cuentas propias sugeridas por nombre ("TRANSFERENCIA A MERCADO PAGO").
- Control de saldo: compara el saldo final del extracto con el de la app después de importar.
- Alta masiva en una sola transacción (`createTxBulk`), origen `import`, `sourceRef = imp:<lote>:<huella>`. Deshacer = borrado lógico del lote (`removeTxBulk`).

### Notas de implementación E9
- Inicio armado con los widgets que declara cada módulo; ahora con título, orden y visibilidad personalizables (Ajustes `dashboardLayout`, por dispositivo). Grilla con relleno denso para no dejar huecos.
- Salud financiera (`src/core/health.ts`): puntaje 0–100 ponderado — liquidez futura 25, fondo de emergencia 25, capacidad de ahorro 20, endeudamiento 15, protección en moneda dura 15 — con la mejora más importante y aviso si falta el gasto variable. Pesos y umbrales como datos.
- Avisos: se muestran 3 en la PC y 1 en el celular, el resto se despliega.
- Plan de desarrollo compacto (barra de avance y etapa en curso).
- Rendimiento: `memoUntilChange` cachea el flujo de fondos y el análisis del asesor hasta que cambia algún dato o ajuste (contador de versión sincrónico en `emit`), así los widgets del inicio comparten un solo cálculo.

### Notas de implementación E10
- Esquema v8: `budgets` (categoría, monto mensual, `fromMonth`). Cambiar un monto crea una versión desde el mes elegido: los meses anteriores conservan su presupuesto. Quitar = versión con monto 0 (la historia no se borra).
- Lógica pura en `src/core/budgets.ts`. Una categoría principal incluye a sus subcategorías.
- Gastado = movimientos reales en pesos del mes. Previsto = recurrentes del mes pendientes o vencidos sin confirmar (los `FlowItem` ahora informan `categoryId`). Proyectado al cierre = gastado + previsto + ritmo diario del gasto variable (lo que no vino de reglas) por los días que faltan.
- Semáforo: excedido (> 100%), atención (≥ 80% o proyectado por encima), en orden.
- Sugerencias: promedio de los últimos 3 meses completos por categoría principal, redondeado a $1.000.
- Avisos en el inicio (excedidos y en riesgo) y widget con los presupuestos más usados.

### Notas de implementación E11
- Esquema v9: `documents` (archivo como Blob + nombre, tipo, fecha, notas y `links` multivalor indexado: `transaction:<id>`, `account:<id>`, `rule:<id>`, `card:<id>`, `loan:<id>`, `goal:<id>`). Un documento puede estar vinculado a varias cosas.
- Los archivos viven en el dispositivo y viajan en el backup (base64). El historial registra los datos del documento, nunca el archivo. Fotos de más de 1,5 MB se achican (lado mayor 2000 px, JPEG). Límite 25 MB por archivo. Borrado lógico.
- Componente reutilizable `<fp-attachments .link=…>` en movimientos, cuentas, recurrentes, tarjetas, préstamos y objetivos. Pantallas Documentos (lista con filtros) y Documento (vista previa de imagen/PDF, datos y vínculos).
- Buscador global (`/buscar`, Ctrl/Cmd+K o "/"): lógica en `src/core/search.ts` (sin tildes, todas las palabras, importes en formato argentino con tolerancia de 0,5%, números también como texto). Cada módulo registra su `SearchProvider` (movimientos, cuentas, categorías, recurrentes, objetivos, documentos) y las secciones del menú también se buscan. Búsquedas recientes en el dispositivo.
- El menú lateral ahora tiene desplazamiento propio y acceso al buscador.

### Notas de implementación E12
- PDF con texto (no escaneado) con pdf.js (build "legacy" para celulares viejos; se carga solo al importar, el worker se guarda en caché al primer uso). `src/core/pdftext.ts` arma renglones por posición y convierte en tabla los que empiezan con fecha y terminan con importes; las columnas Pesos / Dólares / Débito / Crédito / Saldo se asignan por la posición del encabezado. El comprobante inicial va a su columna. También toma "SALDO ACTUAL / TOTAL A PAGAR" para conciliar. Sin parsers por banco: si un formato real no se lee bien, se agrega un ajuste con un PDF de muestra.
- Fechas con nombre de mes ("05-Nov-26", "5 set 2026"). Columna "Importe en dólares" en el mapeo. En cuentas de tarjeta el signo se invierte por defecto.
- Tarjetas bimoneda: opción "Tiene consumos en dólares" crea la cuenta pasivo "<tarjeta> USD" (`usdAccountId`). El detalle muestra la deuda en dólares; la Agenda y el flujo de fondos estiman el pago en pesos al dólar tarjeta (si no hay, oficial) y al confirmar se registra una transferencia entre monedas.
- Conciliación en la revisión de la importación:
  - cuotas ("C.02/06", "CUOTA 2 DE 6") que la app ya generó por una compra en cuotas → "Ya importado";
  - "SU PAGO EN PESOS" en el resumen → transferencia desde la cuenta de pago de la tarjeta;
  - movimientos de la app en el período del archivo que el banco no informa ("en la app y no en el archivo");
  - saldo del resumen del banco contra la deuda de la app después de importar (pesos y dólares), con la diferencia.
- Posibles duplicados ahora también contra lo importado desde otro archivo (ej. la transferencia que llegó en el extracto del banco de origen).
- El formato recordado de un banco se usa solo si con él se leen al menos tantos movimientos como con la detección automática.
- No se aprende la categoría "Otros gastos/ingresos" (es el comodín de lo no categorizado).

### Notas de implementación E13
- Lógica pura en `src/core/reports.ts`: agregación por mes y por categoría principal (devoluciones restan; transferencias no cuentan), totales, comparación por promedio mensual contra el período anterior de igual duración, comercios con más gasto y factores de ajuste por inflación.
- "Pesos de hoy": cada mes se lleva a pesos del último mes con la serie INDEC guardada (E6) y la inflación supuesta para los meses sin dato.
- Pantalla Informes: períodos (6 y 12 meses, este año, año pasado, meses a elección), KPIs con variación, ingresos y gastos por mes (barras + resultado), gastos por categoría contra el período anterior, dónde más gastaste (sin recurrentes), tabla categoría × mes, tasa de ahorro mensual, salud financiera mes a mes y patrimonio neto.
- Esquema v10: `healthHistory` guarda el puntaje de salud de cada mes (se actualiza durante el mes; los cerrados quedan como historia).
- Exportación a Excel (`write-excel-file`, se carga solo al exportar) con hojas Resumen, Categoría por mes, Comparación y Movimientos; "Imprimir / PDF" con estilos de impresión (sin menú ni botones).
- Gráficos: `fp-bar-chart` (barras agrupadas con línea) y `fp-multi-line-chart` con etiquetas y unidades (dinero, %, número).

### Notas de implementación E14
- Esquema v11: tabla `localOnly` con datos que pertenecen al dispositivo (PIN, intentos fallidos, carpeta de backup). No se exporta en el backup ni se pisa al restaurar, ni pasa por la auditoría.
- PIN de 4 a 8 números guardado como hash PBKDF2-SHA256 (150.000 iteraciones, sal aleatoria). Rechaza PIN triviales (1111, 1234). Tras 5 intentos fallidos espera 30 s, y se duplica con cada fallo nuevo. "Olvidé el PIN" borra la base de este dispositivo (escribiendo BORRAR) para restaurar un backup.
- Pantalla de bloqueo antes de registrar módulos: no se carga ningún dato hasta desbloquear. Se vuelve a pedir al salir de la app o tras N minutos sin uso (configurable).
- Límite honesto: el PIN controla el acceso a la app, pero los datos del navegador no quedan cifrados en reposo.
- Backup cifrado: AES-GCM 256 con clave PBKDF2 (250.000 iteraciones). Importar en Ajustes detecta el archivo cifrado y pide la contraseña.
- Backup automático en carpeta (File System Access API, solo Chrome/Edge de PC): un archivo por día `finanzas-backup_AAAA-MM-DD.json`, opcionalmente cifrado. Se ejecuta al abrir la app; si el navegador pide reconfirmar el permiso, aparece una alerta para hacerlo con un toque. Una carpeta de Google Drive para PC sirve para pasar los datos al celular.
- Widget "Primeros pasos" (orden 0.5): 10 chequeos de lo que falta cargar (cuentas, ingresos, fijos, gasto variable, perfil, mercado, backup; tarjetas, presupuestos y PIN opcionales). Se oculta desde el propio widget.

### Notas de implementación E15
- Esquema v12: `categoryRules` (frase normalizada, "contiene" o "empieza con", gasto/ingreso, categoría, cuenta opcional, activa, cantidad aplicada). Viaja en el backup y queda en la auditoría.
- Lógica pura en `src/core/categorize.ts`: coincidencia por palabras completas sobre la descripción normalizada ("CARREFOUR" encuentra "MERPAGO*CARREFOUR 123", "CAR" no). Si varias coinciden gana la de la cuenta y después la frase más larga. Agrupación por comercio (dos primeras palabras significativas, ignorando COMPRA, MERPAGO, TRANSF, RECIBIDA, etc.).
- Orden de sugerencia al importar: reglas → historial → palabras clave. En la carga manual, al escribir comercio o descripción, una regla completa la categoría (marcado "puesta por una regla"; si la cambiás, no se pisa).
- Pantalla Ordenar (`/ordenar`): grupos de lo que está en "Otros" (o de todos los movimientos, para corregir), por período y búsqueda; elegir categoría y "Pasar N" cambia todos los marcados en una sola transacción (`recategorizeBulk`, con auditoría y rev) y crea la regla, que además ordena los "Otros" anteriores al período. Deshacer devuelve cada movimiento a su categoría anterior y borra la regla recién creada.
- Pestaña Reglas: crear, editar, pausar, eliminar, vista previa de cuántos "Otros" ordenaría y "Aplicar a lo que está en Otros". Las reglas solo cambian lo que está en "Otros"; lo ya categorizado se corrige a mano desde la vista "Todos".
- Aviso en el inicio con 5 o más movimientos en "Otros" en 3 meses; al terminar una importación con 3 o más sin categoría, la app ofrece ordenarlos. Paso opcional en "Primeros pasos" y botón "Ordenar" en Movimientos.

### Notas de implementación E16
- Importar backup ofrece **Combinar** (recomendado) o **Reemplazar todo**. Combinar está en `src/data/merge.ts`: arma un plan sin escribir (para mostrar el resumen) y lo aplica en una sola transacción; antes descarga un backup del dispositivo.
- Lo que está de un solo lado se suma. Si el mismo registro (mismo id) está en los dos, queda el de `updatedAt` más reciente; los borrados lógicos también viajan. El historial (auditoría) se une. Tema y diseño del inicio se mantienen.
- Lo creado por separado en cada dispositivo se unifica por clave natural: categorías (tipo + padre + nombre), cuentas (nombre + moneda), tarjetas (cuenta), recurrentes (tipo + nombre), préstamos, objetivos, compras en cuotas, presupuestos, reglas de categoría, feriados, cotizaciones, valuaciones, cierres y formatos de importación. Movimientos generados por la app (sueldo de un mes, cuota, pago de tarjeta, plazo fijo) por su origen, e importados por la huella de la fila + cuenta. Las referencias del backup (cualquier UUID) se reemplazan por los ids locales; las ocurrencias de reglas (`regla:período`) quedan unificadas solas.
- En un registro unificado gana el que se editó después de crearse (rev > 1); si se editaron los dos, el más reciente; si ninguno, el local. Así una cuenta recién creada en el celular no pisa el saldo inicial cargado en la PC.
- Las líneas de cada movimiento viajan con él: si gana la versión del backup se reemplazan todas.

### Ajustes tras revisar datos reales (01/12/2026)
- Resumen PDF de Visa Galicia leído correctamente (renglones, total a pagar). El comprobante a la derecha de la descripción ahora va a su columna, y se leen las fechas de cierre y vencimiento actual y próximo, que se guardan en la tarjeta (al importar o con "Guardar fechas en la tarjeta").
- Tarjetas: la deuda inicial cargada entre el cierre y el vencimiento se toma como saldo del resumen ya cerrado (se paga en ese vencimiento, no en el del mes siguiente).
- Proyección: los previstos vencidos con fecha anterior al saldo inicial de su cuenta no se suman (ya están en ese saldo). En la Agenda se pueden omitir todos juntos. El formulario de recurrentes avisa si el mes de inicio es pasado.
- Tarjetas → **Cargar desde el resumen** (`/tarjetas/resumen`): `src/core/cardstatement.ts` lee del PDF banco, red, últimos 4, límite de compra, pago mínimo, cierre y vencimiento actual y próximo, saldo a pagar (pesos y dólares) y compras en cuotas ("03/06", "C.03/06"). `modules/cards/statement.ts` crea o actualiza la tarjeta (la reconoce por últimos 4 o banco + red): días y fechas reales, deuda con fecha del día siguiente al cierre (o cero si ya está pagado), cuenta en dólares si hace falta, planes de cuotas con `alreadyIn` (las cuotas ya incluidas en la deuda no se registran) y el PDF en Documentos. Si la tarjeta ya tiene movimientos, no toca la deuda y avisa la diferencia con el banco.
- Importar acepta **fotos y capturas** (PNG, JPG, HEIC si el navegador la abre): Tesseract.js en español corre en el dispositivo; el lector (≈6 MB, servido desde `ocr/` de la app, sin CDN, copiado de node_modules en `prebuild`) se descarga la primera vez y queda en caché. Cada renglón reconocido entra a la misma lectura que el PDF. Para capturas de apps se entienden fechas como título ("Hoy", "Ayer", "28 de noviembre"), signo y "$" sueltos e importes sin centavos.
- **Igualar el saldo al del banco**: el saldo del extracto (columna Saldo o "Saldo final / disponible", también de una captura que solo muestra el saldo) se compara con el de la app en esa fecha después de importar; con un toque se corrige el saldo inicial por la diferencia (`matchBankBalance`). Si la fecha es anterior al saldo inicial y la cuenta no tiene movimientos, pasa a ser el saldo inicial a esa fecha.

### Notas de implementación E17 — Carga automática (02/12/2026)
Pedido de Romi: "solo quiero descargar los resúmenes, gestionar los gastos y ver la proyección"; la app pedía demasiados pasos.
- **Cargar resúmenes** (`/cargar` y tarjeta en el Inicio): se eligen todos los archivos del mes juntos (PDF, Excel/CSV, fotos). Sin elegir cuenta, columnas ni revisar filas. `src/modules/inbox/service.ts`.
- `src/core/bankstatement.ts` decide qué es cada archivo (resumen de tarjeta si tiene cierre + pago mínimo + saldo; si no, extracto de cuenta), el banco (nombre, CUIT del banco, billeteras), número de cuenta, CBU, CUIL del titular, movimientos y saldo final (también al fin del período si es posterior al último movimiento). Planillas: "Concepto" + "Detalle" juntos; banco y cuenta desde el nombre del archivo.
- Resúmenes de tarjeta: además del formato Galicia (renglón de 6 fechas), datos con rótulo (Supervielle, Nación: "FECHA CIERRE ACTUAL", "PROXIMO VTO.", "LIMITE DE COMPRAS", "DEBITAREMOS DE SU C.A. …"), titular, número de cuenta de la tarjeta. Solo se toman como movimientos los renglones después del encabezado de movimientos. "MELI 11/26" no son cuotas (sin prefijo, más de 24 = mes/año).
- Extractos: la descripción sigue en los renglones de abajo (hasta 4), así se ve "CUENTA PROPIA", el CUIL y el CBU.
- Por archivo: reconoce la cuenta o tarjeta (número de cuenta/CBU guardado en `refs` / `accountRef`, si no banco + red) o la crea ("Visa Nación (Adrian)" si el titular es otra persona); importa lo nuevo sin duplicar (lo anterior al saldo inicial también: el saldo inicial se corre, incluida la otra cuenta en las transferencias); arma transferencias (pago de tarjeta → la tarjeta por número o banco + red; "SU PAGO" en el resumen ← cuenta de pago; plazo fijo → cuenta "Plazo fijo <banco>"; a cuentas propias por CUIL/nombre y el banco del CBU); y deja saldo o deuda igual a la del banco en la fecha del extracto/cierre. En tarjetas, las cuotas van al mes del resumen y se cargan las que faltan.
- Previstos vencidos (recurrentes) anteriores a los saldos del banco se omiten solos. Todo se puede **deshacer junto**.
- Fotos: antes de leerlas se agrandan (≈2400 px de ancho), se pasan a grises y se estira el contraste; mejora mucho importes y fechas. El signo "=" leído en lugar de "−" se corrige.
- **Inicio simple** por defecto: cargar, disponible y proyección, gastos del mes, tarjetas, próximos vencimientos y asesor (el resto se suma con Personalizar). **Menú corto**: Inicio, Cargar resúmenes, Proyección, Movimientos, Cuentas, Invertir, Simulador, Tarjetas; el resto en "Más secciones". En el celular: Inicio, Cargar, Movimientos, Proyección, Más.
- Probado con resúmenes reales de Galicia (Visa y caja de ahorro), Supervielle (Visa, Mastercard y planilla de movimientos) y una captura de Visa Nación: deudas, vencimientos, cuotas y saldos iguales a los del banco. Los archivos reales no se guardan en el repositorio.
