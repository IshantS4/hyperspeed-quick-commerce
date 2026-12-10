from enum import StrEnum


class OrderStatus(StrEnum):
    PLACED = "placed"
    ACCEPTED = "accepted"
    PICKING = "picking"
    READY_FOR_DISPATCH = "ready_for_dispatch"
    ASSIGNED = "assigned"
    PICKED_UP = "picked_up"
    OUT_FOR_DELIVERY = "out_for_delivery"
    DELIVERED = "delivered"
    CANCELLED = "cancelled"


class OrderPriority(StrEnum):
    LOW = "low"
    NORMAL = "normal"
    HIGH = "high"
    URGENT = "urgent"


class StoreStatus(StrEnum):
    OPEN = "open"
    BUSY = "busy"
    CLOSED = "closed"


class RiderStatus(StrEnum):
    AVAILABLE = "available"
    ASSIGNED = "assigned"
    ON_DELIVERY = "on_delivery"
    ON_BREAK = "on_break"
    OFFLINE = "offline"


class DispatchMode(StrEnum):
    BASELINE = "baseline"
    OPTIMIZED = "optimized"


class SimulationRunStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class DisruptionType(StrEnum):
    DEMAND_SURGE = "demand_surge"
    RAIN = "rain"
    RIDER_SHORTAGE = "rider_shortage"
    STORE_STOCK_OUT = "store_stock_out"


class RoutingMode(StrEnum):
    OSRM = "osrm"
    LOCAL_GRAPH = "local_graph"
    SIMULATED_ESTIMATE = "simulated_estimate"


class SolverStatus(StrEnum):
    OPTIMAL = "optimal"
    FEASIBLE = "feasible"
    TIMEOUT = "timeout"
    INFEASIBLE = "infeasible"
    ERROR = "error"
    FALLBACK = "fallback"


class EtaStatus(StrEnum):
    AVAILABLE = "available"
    PENDING = "pending"
    UNAVAILABLE = "unavailable"


class StopType(StrEnum):
    PICKUP = "pickup"
    DELIVERY = "delivery"


class DataMode(StrEnum):
    LIVE = "live"
    SIMULATION = "simulation"
    DEGRADED = "degraded"


class BaselinePolicy(StrEnum):
    NEAREST_STORE_FIRST_AVAILABLE_RIDER = "nearest_store_first_available_rider"


class SlaState(StrEnum):
    WITHIN_SLA = "within_sla"
    AT_RISK = "at_risk"
    BREACHED = "breached"


class DependencyStatus(StrEnum):
    AVAILABLE = "available"
    UNAVAILABLE = "unavailable"
    DISABLED = "disabled"


class HealthStatus(StrEnum):
    OK = "ok"
    DEGRADED = "degraded"


class OperationEvent(StrEnum):
    ORDER_CREATED = "order.created"
    ORDER_STATUS_UPDATED = "order.status_updated"
    ORDER_ETA_UPDATED = "order.eta_updated"
    STORE_LOAD_UPDATED = "store.load_updated"
    STORE_INVENTORY_UPDATED = "store.inventory_updated"
    RIDER_LOCATION_UPDATED = "rider.location_updated"
    RIDER_STATUS_UPDATED = "rider.status_updated"
    DISPATCH_PLAN_CREATED = "dispatch.plan_created"
    DISPATCH_ASSIGNMENT_UPDATED = "dispatch.assignment_updated"
    ROUTE_UPDATED = "route.updated"
    SIMULATION_STARTED = "simulation.started"
    SIMULATION_PROGRESS_UPDATED = "simulation.progress_updated"
    SIMULATION_DISRUPTION_TRIGGERED = "simulation.disruption_triggered"
    SIMULATION_METRICS_UPDATED = "simulation.metrics_updated"
    SIMULATION_COMPLETED = "simulation.completed"
    SLA_WARNING = "sla.warning"
