# Arquitectura — App de Finanzas Personales

Estado: **aprobada** (29/11/2026). E0, E1 y E2 aprobadas; E3 construida, pendiente de aprobación.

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

## 10. Plan de desarrollo por etapas

| Etapa | Contenido |
|---|---|
| E0 Base | Estructura, diseño, navegación, base de datos, migraciones, configuración, backup |
| E1 Cuentas y movimientos | Cuentas, categorías, monedas y cotizaciones, gastos/ingresos manuales, transferencias |
| E2 Reglas | Feriados, sueldos y aguinaldo, gastos fijos, índices (alquiler ICL) |
| E3 Tarjetas y cuotas | Tarjetas, cuotas, cancelación anticipada, resúmenes, pago de tarjeta |
| E4 Flujo de fondos | Proyección diaria y mensual, disponible hoy, capacidad de compra |
| E5 Dashboard | Panel principal y alertas |
| E6 Presupuestos | Por categoría, con semáforo |
| E7 Patrimonio y objetivos | Bienes, valuaciones, cierres mensuales, evolución, objetivos |
| E8 Documentos y buscador | Adjuntos y búsqueda global |
| E9 Importación CSV/Excel | Asistente de mapeo y duplicados |
| E10 PDF y conciliación | Parsers por banco e inconsistencias |
| E11 Informes y salud financiera | Gráficos e indicadores |
| E12 Simulador | Escenarios de compra y su impacto |

---

## 11. Decisiones tomadas (29/11/2026)

1. **Dispositivos:** PC y celular. App instalable en ambos; datos entre dispositivos vía backup hasta que exista sincronización.
2. **Código:** repositorio GitHub `finanzas-personales`, publicación automática en GitHub Pages.
3. **Cuotas:** prorrateo por mes de resumen; cuotas futuras como pasivo comprometido.

## 12. Estado de avance

| Etapa | Estado |
|---|---|
| E0 Base | Aprobada y publicada |
| E1 Cuentas y movimientos | Aprobada y publicada |
| E2 Reglas recurrentes | Aprobada y publicada |
| E3 Tarjetas y cuotas | Construida (62 tests OK), pendiente de aprobación |
| E4 en adelante | Pendientes |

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
- Limitación actual: tarjetas solo en pesos; los consumos en dólares de un resumen bimonetario se cargan por ahora en pesos.
