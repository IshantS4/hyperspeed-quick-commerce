from http import HTTPStatus
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.schemas.common import ApiError, ErrorDetail, ErrorResponse

ERROR_RESPONSES = {
    422: {"model": ErrorResponse, "description": "Invalid request"},
    500: {"model": ErrorResponse, "description": "Unexpected server error"},
}
STUB_RESPONSE = {501: {"model": ErrorResponse, "description": "Phase 1 contract stub"}}
NOT_FOUND_RESPONSE = {404: {"model": ErrorResponse, "description": "Resource not found"}}


def not_implemented() -> HTTPException:
    return HTTPException(501, "This operation is a Phase 1 contract stub.")


def error_response(
    status_code: int,
    code: str,
    message: str,
    *,
    details: list[ErrorDetail] | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    response = ErrorResponse(
        error=ApiError(code=code, message=message, details=details or [], request_id=uuid4())
    )
    return JSONResponse(response.model_dump(mode="json"), status_code=status_code, headers=headers)


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def invalid_request(_request: Request, exc: RequestValidationError) -> JSONResponse:
        details = [
            ErrorDetail(location=list(error["loc"]), type=error["type"]) for error in exc.errors()
        ]
        return error_response(422, "VALIDATION_ERROR", "The request is invalid.", details=details)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        try:
            status = HTTPStatus(exc.status_code)
            code, message = status.name, status.phrase
        except ValueError:
            code, message = "HTTP_ERROR", "The request could not be completed."
        if exc.status_code == 501:
            message = "This operation is a Phase 1 contract stub."
        return error_response(exc.status_code, code, message, headers=exc.headers)

    @app.exception_handler(Exception)
    async def server_error(_request: Request, _exc: Exception) -> JSONResponse:
        return error_response(500, "INTERNAL_SERVER_ERROR", "An unexpected server error occurred.")
