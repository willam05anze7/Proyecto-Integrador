import re

from fastapi import HTTPException


def verify_firebase_subject(authorization: str | None, project: str) -> str:
    if not authorization or not re.fullmatch(r"Bearer [A-Za-z0-9_.-]{20,8000}", authorization):
        raise HTTPException(401, "Se requiere una sesión móvil autenticada.")
    if not project:
        raise HTTPException(503, "El proyecto Firebase no está configurado.")
    try:
        import firebase_admin
        from firebase_admin import auth
        from firebase_admin.exceptions import FirebaseError
    except ImportError as error:
        raise HTTPException(503, "El verificador Firebase no está disponible.") from error
    try:
        application = firebase_admin.get_app()
    except ValueError:
        # La inicialización con credenciales del entorno pertenece al despliegue.
        raise HTTPException(503, "La aplicación Firebase no está inicializada.") from None
    try:
        claims = auth.verify_id_token(authorization.split(" ", 1)[1], app=application, check_revoked=True)
    except (auth.InvalidIdTokenError, auth.RevokedIdTokenError, auth.UserDisabledError, ValueError) as error:
        raise HTTPException(401, "Sesión móvil inválida.") from error
    except FirebaseError as error:
        raise HTTPException(503, "La autoridad móvil no está disponible.") from error
    subject = claims.get("sub")
    if claims.get("aud") != project or claims.get("iss") != f"https://securetoken.google.com/{project}" or not isinstance(subject, str) or not 1 <= len(subject) <= 128:
        raise HTTPException(401, "Sesión móvil incompatible.")
    return subject
