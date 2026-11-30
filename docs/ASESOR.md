# Módulo Asesor Financiero Inteligente — diseño

Estado: **aprobado** (29/11/2026). Asesor y datos de mercado construidos en E6; simulador de estrategias construido en E7. Plan completo (E0–E13) al 30/11/2026.

---

## 1. Qué hace y qué no hace

**Hace:** analiza tu situación real (flujo de fondos, liquidez, deudas, objetivos, patrimonio y compromisos futuros) y genera:
- un **diagnóstico** con indicadores,
- una **asignación sugerida** del dinero disponible por "capas",
- **recomendaciones concretas, con números**, cada una con su explicación,
- **simulaciones** de estrategias comparadas a 1, 3 y 5 años.

**No hace:** no mueve dinero, no ejecuta inversiones y no decide por vos. Tampoco puede predecir el mercado: no puede decirte *cuándo* va a subir el dólar. Lo que sí puede decirte es *cuánto* de tu ahorro conviene tener dolarizado según tu perfil y tus plazos. Cada recomendación muestra los supuestos que usa, para que puedas cuestionarlos.

---

## 2. Cómo razona: asignación por capas

El dinero se asigna en orden de prioridad. Una capa recién se llena cuando la anterior está cubierta.

| Capa | Para qué | Cuánto | Dónde (ejemplos) |
|---|---|---|---|
| 1. Operativa | Pagos de los próximos 30–60 días | Compromisos de la Agenda (alquiler, tarjetas, servicios) menos ingresos seguros del período | Cuenta bancaria / remunerada con liquidez inmediata |
| 2. Fondo de emergencia | Imprevistos (pérdida de ingreso, salud, auto) | N meses de gastos esenciales. N depende del perfil y de la estabilidad de ingresos (por defecto: 3 / 6 / 6) | Remunerada, FCI money market |
| 3. Deudas caras | Cancelar antes de invertir | Deudas cuyo costo supera el rendimiento esperado de una inversión conservadora | Precancelación |
| 4. Objetivos con fecha | Lo que ya tiene destino (escritura, viaje, auto) | Según el monto y la fecha de cada objetivo | Instrumento acorde al plazo: plazo fijo, FCI, bonos, USD |
| 5. Excedente de largo plazo | Hacer crecer el patrimonio | Lo que sobra | Mezcla según perfil: USD, CEDEARs, bonos, FCI, acciones |

Así salen recomendaciones como "este mes podrías invertir el 30% de tus ahorros": es lo que queda después de cubrir las capas 1 a 4.

---

## 3. Perfil de inversora

- **Cuestionario corto** (horizonte, reacción ante pérdidas, estabilidad de ingresos, experiencia). Sugiere un perfil, pero la última palabra es tuya y lo podés cambiar cuando quieras.
- Cada perfil define: meses de fondo de emergencia, riesgo máximo aceptado, porcentaje máximo en renta variable, porcentaje mínimo dolarizado y plazo mínimo para instrumentos de riesgo.
- **Los perfiles son datos editables**, no código: se puede crear uno propio o ajustar porcentajes.

---

## 4. Instrumentos y supuestos de mercado (configurables)

**Catálogo de instrumentos** (se pueden agregar sin programar): cuenta remunerada, FCI money market, plazo fijo tradicional, plazo fijo UVA, FCI T+1, bonos CER, bonos en USD, dólar MEP, CEDEARs, acciones, etc. Cada uno tiene:
- moneda, liquidez (en cuántos días disponés del dinero), nivel de riesgo 1 a 5 y plazo mínimo recomendado,
- **rendimiento esperado editable, con fecha y fuente**,
- tope de importe remunerado, cuando corresponde.

**Supuestos de mercado** (fechados): inflación esperada, devaluación esperada, tasas de plazo fijo y de cuentas remuneradas, y rendimiento esperado en USD de la renta variable. Las tasas cambian casi todas las semanas y algunas billeteras remuneran solo hasta cierto monto. Por eso la app muestra la fecha de cada dato y avisa cuando está viejo.

**Desde E6:** dólar, inflación INDEC, tasas de plazo fijo por banco y el FCI money market de Mercado Pago se traen solos de fuentes públicas (DolarAPI y ArgentinaDatos). Devaluación y rendimiento de renta variable siguen siendo supuestos editables. Ualá, Naranja X y remuneradas: TNA cargada en cada cuenta.

---

## 5. Motor de recomendaciones (extensible)

Cada recomendación sale de una **regla** independiente que se registra como plugin:

```
Regla → evalúa(situación, perfil, supuestos) → [Recomendación]

Recomendación:
  título, mensaje con números concretos,
  por qué (explicación simple),
  datos usados (con fecha),
  prioridad (alta / media / baja),
  acción sugerida ("mover $X de Galicia a una remunerada"),
  nivel de confianza
```

Reglas iniciales:
1. Liquidez operativa insuficiente o excesiva.
2. Fondo de emergencia: cobertura en meses y cuánto falta.
3. Dinero inmovilizado: saldo ocioso en cuentas que no rinden.
4. Compromisos fuertes próximos: más liquidez antes de picos (matrícula, garantía, aguinaldo que no alcanza…).
5. Deuda vs inversión: comparar el costo de la deuda (CFT) con el rendimiento conservador esperado.
6. Objetivos: si van atrasados o se pueden acelerar con el excedente.
7. Dolarización: proporción en USD vs objetivo del perfil.
8. Riesgo vs perfil: la cartera actual es más agresiva o más conservadora que tu perfil.
9. Plazo fijo vs remunerada: cuándo conviene inmovilizar 30 días (tasa, monto, sin pagos en esos 30 días).
10. Topes de remuneración: si superás el tope de una billetera, repartir.

**Agregar una estrategia nueva = agregar una regla**, sin tocar las demás. La inteligencia artificial puede entrar más adelante como un proveedor más: redacta y profundiza explicaciones a partir del mismo análisis, mientras los números los sigue calculando el motor, que es verificable.

La base ya existe desde E4: el flujo de fondos proyectado (`buildCashflow`) da liquidez, compromisos, mínimos futuros y capacidad de compra, que son los insumos de las reglas 1, 2, 4 y 9.

---

## 6. Simulador de estrategias

- **Una estrategia** = cómo se reparte el ahorro mensual y el stock entre instrumentos. Ejemplos: "100% remunerada", "plazo fijo renovado", "compro USD todos los meses", "80% conservador + 20% CEDEARs", "la asignación sugerida".
- Proyecta a **1, 3 y 5 años** sobre tu flujo de fondos real (sueldos, alquiler, cuotas, objetivos).
- **Tres escenarios** por estrategia (pesimista, base y optimista), con los supuestos a la vista.
- Muestra el resultado en **pesos nominales, pesos de hoy (descontada la inflación) y dólares**, porque en Argentina comparar solo pesos nominales engaña.
- Compara estrategias en tabla y gráfico. Para la pregunta "¿cuál maximiza mi patrimonio?" la respuesta va siempre condicionada a los supuestos, con una prueba de sensibilidad: qué pasa si la devaluación es mayor o menor.
- La simulación de compras ("¿puedo comprar X?") ya está en E4, dentro de Flujo de fondos.

---

## 7. Educación financiera

- Cada recomendación tiene un "¿Por qué?" en lenguaje simple.
- Un glosario integrado (TNA vs TEA, CFT, FCI money market, CER, MEP, CEDEAR, riesgo y liquidez), enlazado desde las recomendaciones.

---

## 8. Orden en el plan (aprobado)

| Etapa | Contenido |
|---|---|
| E4 | Flujo de fondos ✅ |
| E5 | Patrimonio, **inversiones por instrumento, préstamos con tasa** y objetivos |
| E6 | **Asesor v1** ✅: perfil, datos de mercado automáticos, diagnóstico, asignación por capas, recomendaciones con explicación |
| E7 | **Simulador de estrategias** ✅ |
| E8 | Importar extractos CSV/Excel (adelantada) ✅ |
| E9 | Dashboard completo ✅ (incluye puntaje de salud financiera) |
| E10 | Presupuestos ✅ |
| E11 | Documentos y buscador ✅ |
| E12 | PDF de tarjetas y conciliación (incluye tarjetas en USD) ✅ |
| E13 | Informes e indicadores de salud ✅ |

---

## 9. Límites a tener presentes

- Las recomendaciones valen lo que valen los supuestos. Por eso son editables y siempre están a la vista.
- La app no conoce noticias, política ni el riesgo de un emisor en particular.
- Es una herramienta personal de análisis. Para decisiones grandes (comprar una propiedad, invertir montos importantes), conviene validarlas con un asesor matriculado.
