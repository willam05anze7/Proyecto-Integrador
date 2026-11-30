import { VehicleDetails } from "../../../../components/catalog/vehicle-details";
export default async function Page({ params }: { params: Promise<{ placa: string }> }) {
  return <VehicleDetails plate={(await params).placa} />;
}
