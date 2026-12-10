# Global Car

El proyecto está separado en dos aplicaciones:

- `frontend/`: interfaz Next.js.
- `backend/`: API FastAPI.

## Preparación inicial

En la primera terminal, instala las dependencias del frontend:

```powershell
cd frontend
npm install
```

En otra terminal, prepara el backend:

```powershell
cd backend
python -m venv .venv
Copy-Item .env.example .env
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Configura la URL, la clave pública y la clave de servicio de Supabase en `backend/.env`. La clave de servicio queda en el servidor.

## Iniciar el frontend

En una terminal, desde la raíz:

```powershell
cd frontend
npm run dev
```

Abre `http://localhost:3000`.

## Iniciar el backend

En otra terminal, desde la raíz:

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload
```

La API estará en `http://127.0.0.1:8000`; su documentación está en `/docs`.

Para habilitar el acceso web por correo con Supabase Auth, sigue la configuración y el procedimiento del [README del backend](./backend/README.md).
