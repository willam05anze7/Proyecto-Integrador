import { Suspense } from "react";
import { AuthForm } from "../../../components/layout/auth";
export default function Page() { return <Suspense><AuthForm mode="login" /></Suspense>; }
