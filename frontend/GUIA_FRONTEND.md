# Global Car · Guía para el rediseño del frontend

Global Car es una aplicación de alquiler de vehículos. Incluye inicio y catálogo públicos, fichas por vehículo, registro e inicio de sesión, reserva y perfil del cliente, y un panel interno por roles. El panel agrupa flota, reservas, cobros, entrega y devolución, taller y reportes, entre otros módulos.

## Cómo probarlo

Desde la raíz del proyecto, abre PowerShell y ejecuta:

```powershell
cd frontend
npm install
npm run dev
```

Abre `http://localhost:3000`. Entra a `/catalogo` para probar la búsqueda por marca, modelo y año, fechas, sucursal, categoría, combustible y tarifa diaria en bolivianos. Por ejemplo, selecciona **Eléctrico** y un máximo de **Bs. 450**, sin fechas, para ver el Nissan Leaf de la flota inicial. Si el navegador tiene una flota o tarifas guardadas de otra sesión de demo, usa una ventana privada para ver los datos iniciales sin borrar lo guardado. En `/login` puedes escoger un rol de demostración para revisar las pantallas internas.

## Cómo está hecho

El frontend usa Next.js con App Router, React y TypeScript. Las carpetas entre paréntesis agrupan pantallas sin cambiar sus URL. La API usa FastAPI y se conecta a Supabase. El frontend usa datos de demostración por defecto y varias operaciones se guardan en el navegador. Consulta [ENTREGA_FRONTEND.md](../docs/ENTREGA_FRONTEND.md) como referencia de la integración y la base de datos.

| Ubicación | Qué encontrarás |
| --- | --- |
| `app/(public)/`, `app/(auth)/`, `app/(cliente)/`, `app/panel/` | Rutas de inicio, catálogo, autenticación, clientes y panel. |
| `components/catalog/` | Inicio público, formulario de búsqueda, catálogo, tarjetas y detalle. |
| `components/layout/`, `components/ui/`, `app/layout.tsx` | Navegación, preferencias, componentes compartidos y estructura general. |
| `app/globals.css`, `tailwind.config.ts` | Estilos globales, colores de los temas claro y oscuro, y configuración de Tailwind. |
| `app/services/`, `app/mocks/`, `app/models/`, `lib/` | Carga y almacenamiento de datos, muestras, modelos y reglas de negocio. Los criterios del catálogo están en `lib/catalog-filters.ts`. |
| `i18n/`, `public/images/` | Textos en español e inglés e imágenes locales. |

## Encargo de diseño

1. Abre `app/globals.css` y ajusta la paleta en `:root` y `:root[data-theme="dark"]`. Revisa el contraste del texto, los enlaces, el foco, los campos y los estados en ambos temas.
2. Trabaja en `components/catalog/` para mejorar la jerarquía y el espaciado del formulario y las tarjetas. Dale prioridad al nombre del vehículo, el precio por día, el combustible y el botón para ver la ficha.
3. Prueba el catálogo en móvil y escritorio, en español e inglés. Comprueba que los campos sean fáciles de leer, que se pueda navegar con teclado y que se entiendan los estados de carga, error y búsqueda sin resultados.
4. Recorre inicio, catálogo, ficha, reserva y panel después de los cambios. Ejecuta `npm test` para revisar las reglas del frontend. Mantén el trabajo de rediseño en los componentes y estilos, y conserva [ENTREGA_FRONTEND.md](../docs/ENTREGA_FRONTEND.md) como referencia.
