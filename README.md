# Finanzas personales

Sistema de gestión financiera personal. Aplicación web instalable (PWA) que funciona
offline y guarda **todos los datos localmente** en el navegador (IndexedDB).
No hay servidor: GitHub Pages solo entrega los archivos de la app.

La arquitectura completa está en [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md).

## Uso

- **Web:** `https://<usuario>.github.io/finanzas-personales/`
- **Instalar en el celular:** abrir el link en Chrome → menú ⋮ → *Agregar a la pantalla principal*.
- **Instalar en la PC:** abrir el link en Chrome/Edge → ícono de instalar en la barra de direcciones.

> Los datos de la PC y del celular son independientes hasta que exista sincronización.
> Para pasar datos de uno a otro: **Ajustes → Exportar backup** en uno, **Importar backup** en el otro.

## Desarrollo

```bash
npm install
npm run dev        # servidor local con recarga
npm test           # tests unitarios (core + datos)
npm run typecheck  # verificación de tipos
npm run build      # genera dist/
```

## Estructura

```
src/
  app/        shell, router, registro de módulos, plan de etapas
  core/       lógica pura: dinero, fechas, eventos, ids
  data/       base de datos, esquema versionado, repositorios, auditoría, backup
  ui/         sistema de diseño: tokens, estilos, íconos, diálogos
  modules/    un módulo por funcionalidad (dashboard, settings, …)
tests/        tests unitarios
```

### Agregar un módulo
1. Crear `src/modules/<nombre>/index.ts` que exporte un `AppModule`
   (rutas, menú, widgets, alertas, búsqueda).
2. Sumarlo a `src/modules/index.ts`.
3. Si necesita tablas: agregar una **nueva** versión al final de `src/data/schema.ts`
   (nunca editar una versión existente).

### Reglas
- La UI nunca accede a la base directamente: usa servicios / `Repository`.
- Nada se borra: borrado lógico + log de auditoría.
- Importes en centavos (enteros). Fechas como `YYYY-MM-DD`.

## Etapas

| Etapa | Estado |
|---|---|
| E0 Base (estructura, diseño, base de datos, backup) | ✅ |
| E1 Cuentas, categorías, cotizaciones, movimientos y transferencias | ✅ |
| E2 Reglas recurrentes, agenda y feriados | ✅ |
| E3 Tarjetas, cuotas, resúmenes y pagos | ✅ |
| E4 Flujo de fondos | ⏳ |
| E5 Dashboard | ⏳ |
| E6 Presupuestos | ⏳ |
| E7 Patrimonio y objetivos | ⏳ |
| E8 Documentos y buscador | ⏳ |
| E9 Importar CSV/Excel | ⏳ |
| E10 PDF y conciliación | ⏳ |
| E11 Informes y salud financiera | ⏳ |
| E12 Simulador | ⏳ |
