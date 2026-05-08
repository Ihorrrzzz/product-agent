from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, HttpUrl, field_validator


InputKind = Literal["category", "url", "keyword"]


class Product(BaseModel):
    id: str
    name: str
    brand: str
    category: str
    subcategory: Optional[str] = None
    price: float
    currency: str = "USD"
    rating: Optional[float] = None
    review_count: Optional[int] = None
    description: str = ""
    features: list[str] = Field(default_factory=list)
    url: Optional[str] = None


class AgentInput(BaseModel):
    """User-supplied input plus what the parser made of it."""
    raw: str
    kind: InputKind
    value: str  # normalized: lowercase keyword, or url string
    rejected_reason: Optional[str] = None

    @property
    def is_rejected(self) -> bool:
        return self.rejected_reason is not None


class SearchHit(BaseModel):
    product: Product
    score: float


class WebFetchResult(BaseModel):
    url: str
    title: str
    excerpt: str
    fetched_at: datetime
    # Mock signal — set True when our fake fetcher recognized the URL pattern
    matched_known_pattern: bool = True


class QualityIssue(BaseModel):
    code: str
    message: str
    severity: Literal["error", "warning"] = "error"


class QualityCheckResult(BaseModel):
    passed: bool
    issues: list[QualityIssue] = Field(default_factory=list)

    def errors(self) -> list[QualityIssue]:
        return [i for i in self.issues if i.severity == "error"]


class CompetitorRef(BaseModel):
    product_id: str
    name: str
    price: float
    notable: str  # one-liner: why it's worth comparing against


class Recommendation(BaseModel):
    """The draft the agent produces. This is the structured output."""
    headline: str
    target_product_id: Optional[str] = None
    target_product_name: str
    category: str
    summary: str
    pros: list[str]
    cons: list[str]
    best_for: list[str]
    competitors: list[CompetitorRef] = Field(default_factory=list)
    price_note: str  # e.g. "$249 at retail" — must reference a real number from research
    confidence: Literal["low", "medium", "high"]

    @field_validator("pros", "cons", "best_for")
    @classmethod
    def _no_empty_bullets(cls, v: list[str]) -> list[str]:
        cleaned = [s.strip() for s in v if s and s.strip()]
        if not cleaned:
            raise ValueError("at least one non-empty entry required")
        return cleaned


class ToolCallLog(BaseModel):
    tool: str
    input: dict
    output_summary: str
    duration_ms: int


class AgentResult(BaseModel):
    input: AgentInput
    recommendation: Optional[Recommendation] = None
    quality: Optional[QualityCheckResult] = None
    tool_calls: list[ToolCallLog] = Field(default_factory=list)
    refused: bool = False
    refusal_reason: Optional[str] = None
    duration_ms: int = 0

    def human_summary(self) -> str:
        if self.refused:
            return f"Refused: {self.refusal_reason}"
        r = self.recommendation
        if r is None:
            return "No recommendation produced."
        lines = [
            f"# {r.headline}",
            "",
            f"**Product:** {r.target_product_name}  ({r.category})",
            f"**Price:** {r.price_note}",
            f"**Confidence:** {r.confidence}",
            "",
            r.summary,
            "",
            "**Pros**",
            *(f"- {p}" for p in r.pros),
            "",
            "**Cons**",
            *(f"- {c}" for c in r.cons),
            "",
            "**Best for**",
            *(f"- {b}" for b in r.best_for),
        ]
        if r.competitors:
            lines += ["", "**Worth comparing against**"]
            lines += [
                f"- {c.name} (${c.price:.2f}) — {c.notable}" for c in r.competitors
            ]
        return "\n".join(lines)
