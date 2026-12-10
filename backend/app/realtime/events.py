import json
from collections.abc import Sequence
from uuid import UUID, uuid4

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.domain.enums import OperationEvent
from app.models.base import utc_now
from app.schemas.operations import OperationsEvent, OperationsNotice

CHANNEL_SQL = "'hyperspeed_ops_' || md5(current_database() || ':' || current_schema())"


class CommittedNotice(OperationsNotice):
    event_id: UUID

    def envelope(self, sequence: int) -> OperationsEvent:
        return OperationsEvent(
            event=self.event, occurred_at=self.occurred_at, sequence=sequence, data=self.data
        )


def operation(event: OperationEvent, **data: object) -> OperationsNotice:
    return OperationsNotice(event=event, occurred_at=utc_now(), data=data)


def queue_operation_events(session: Session, messages: Sequence[OperationsNotice]) -> None:
    """Queue notifications in the writer's transaction so rollback also discards its events."""
    if messages:
        records = [
            {**message.model_dump(mode="json"), "event_id": str(uuid4())} for message in messages
        ]
        session.execute(
            text(
                f"SELECT pg_notify({CHANNEL_SQL}, value) "
                "FROM jsonb_array_elements_text(CAST(:messages AS jsonb)) "
                "WITH ORDINALITY AS notice(value, position) ORDER BY position"
            ),
            {"messages": json.dumps(records)},
        )
