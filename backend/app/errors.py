from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class ApiException(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        fields: dict[str, str] | None = None,
    ) -> None:
        self.status_code = status_code
        self.code = code
        self.message = message
        self.fields = fields
        super().__init__(message)


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiException)
    async def handle_api_exception(_request: Request, exc: ApiException) -> JSONResponse:
        payload: dict[str, object] = {"code": exc.code, "message": exc.message}
        if exc.fields:
            payload["fields"] = exc.fields
        return JSONResponse(status_code=exc.status_code, content=payload)

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        fields: dict[str, str] = {}
        for err in exc.errors():
            loc = [str(part) for part in err.get("loc", []) if part not in ("body", "query", "path")]
            key = ".".join(loc) if loc else "form"
            msg = err.get("msg", "Invalid value.")
            if key not in fields:
                fields[key] = msg
        first_msg = next(iter(fields.values()), "Please check the highlighted fields.")
        return JSONResponse(
            status_code=422,
            content={
                "code": "validation_error",
                "message": first_msg,
                "fields": fields,
            },
        )

    @app.exception_handler(HTTPException)
    async def handle_http_exception(_request: Request, exc: HTTPException) -> JSONResponse:
        detail = exc.detail if isinstance(exc.detail, str) else "Request failed."
        code_map = {
            401: "unauthorized",
            403: "forbidden",
            404: "not_found",
            409: "conflict",
            429: "rate_limited",
        }
        return JSONResponse(
            status_code=exc.status_code,
            content={"code": code_map.get(exc.status_code, "http_error"), "message": detail},
        )
