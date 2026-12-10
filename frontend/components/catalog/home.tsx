"use client";

import Link from "next/link";
import { getCatalogOptions, getVehicles } from "../../app/services/catalog.service";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";
import { SearchForm } from "./search";
import { VehicleCard } from "./vehicle-card";

const bookingSteps = ["Elige un vehículo", "Prepara tu reserva", "Registra el adelanto"];
const weekdays = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

export function Home() {
  const { t } = usePreferences();
  const catalog = useResource(getCatalogOptions);
  const featured = useResource(getVehicles);

  return <main>
    <section className="hero">
      <div className="container hero-content">
        <p className="eyebrow">{t("Alquiler de vehículos")}</p>
        <h1>{t("Encuentra tu próximo vehículo")}</h1>
        <p>{t("Busca por fecha, sucursal y categoría.")}</p>
      </div>
    </section>
    <div className="container home-content">
      <div className="panel-card home-search"><SearchForm variant="home" /></div>
      <section>
        <h2>{t("Categorías")}</h2>
        {catalog.value ? <div className="category-list">{catalog.value.categories.map((category) => (
          <Link key={category.id_categoria} href={`/catalogo?category=${category.id_categoria}`} className="category-link">{t(category.nombre)} <span aria-hidden="true">↗</span></Link>
        ))}</div> : <ResourceState {...catalog} />}
      </section>
      <section>
        <div className="section-heading"><h2>{t("Vehículos destacados")}</h2><Link href="/catalogo">{t("Ver catálogo")} ↗</Link></div>
        {featured.value ? <div className="vehicle-grid">{featured.value.map((vehicle) => <VehicleCard key={vehicle.placa} vehicle={vehicle} />)}</div> : <ResourceState {...featured} />}
      </section>
      <section>
        <h2>{t("Cómo funciona")}</h2>
        <ol className="steps-overview">{bookingSteps.map((step) => <li key={step}>{t(step)}</li>)}</ol>
      </section>
      <section>
        <h2>{t("Sucursales")}</h2>
        <div className="category-list">{catalog.value?.branches.map((branch) => {
          const hours = catalog.value?.hours.filter((item) => item.id_sucursal === branch.id_sucursal);
          return <article key={branch.id_sucursal} className="panel-card">
            <h3>{branch.nombre}</h3><p>{branch.direccion}</p>
            {branch.horario_atencion && <p>{branch.horario_atencion}</p>}
            {hours?.filter((hour) => !hour.cerrado).map((hour) => <p key={hour.id_horario}>{t(weekdays[hour.dia_semana - 1])} · {hour.hora_apertura}–{hour.hora_cierre}</p>)}
          </article>;
        })}</div>
      </section>
    </div>
  </main>;
}
