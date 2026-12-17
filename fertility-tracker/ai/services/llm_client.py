"""LLM Client for Fertility Tracker AI Engine.

Supports Ollama (local) with optional remote fallback (vLLM, TGI, OpenAI-compatible).
Includes retry logic, streaming, and structured output parsing.
"""

import asyncio
import json
import logging
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, AsyncGenerator, Optional

import httpx
from pydantic import BaseModel, ValidationError

from ai.config import get_config, get_generation_params

logger = logging.getLogger(__name__)


@dataclass
class LLMResponse:
    """Structured response from LLM."""
    content: str
    model: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    latency_ms: int = 0
    finish_reason: str = "stop"
    raw: dict | None = None


class LLMClientBase(ABC):
    """Abstract base class for LLM clients."""

    @abstractmethod
    async def generate(
        self,
        prompt: str,
        system_prompt: str | None = None,
        temperature: float = 0.2,
        top_p: float = 0.9,
        max_tokens: int = 1500,
        stream: bool = False,
    ) -> LLMResponse | AsyncGenerator[str, None]:
        """Generate completion from prompt."""
        pass

    @abstractmethod
    async def health_check(self) -> bool:
        """Check if the LLM service is available."""
        pass

    @property
    @abstractmethod
    def model_name(self) -> str:
        """Return the model name."""
        pass


class OllamaClient(LLMClientBase):
    """Ollama local LLM client."""

    def __init__(
        self,
        base_url: str,
        model: str,
        timeout: int = 60,
    ):
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.timeout = timeout
        self._client: httpx.AsyncClient | None = None

    @property
    def model_name(self) -> str:
        return self.model

    async def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                base_url=self.base_url,
                timeout=httpx.Timeout(self.timeout),
            )
        return self._client

    async def generate(
        self,
        prompt: str,
        system_prompt: str | None = None,
        temperature: float = 0.2,
        top_p: float = 0.9,
        max_tokens: int = 1500,
        stream: bool = False,
    ) -> LLMResponse | AsyncGenerator[str, None]:
        client = await self._get_client()

        payload = {
            "model": self.model,
            "prompt": prompt,
            "system": system_prompt,
            "options": {
                "temperature": temperature,
                "top_p": top_p,
                "num_predict": max_tokens,
            },
            "stream": stream,
        }

        start_time = time.perf_counter()

        if stream:
            return self._stream_generate(client, payload, start_time)

        try:
            response = await client.post("/api/generate", json=payload)
            response.raise_for_status()
            data = response.json()
            latency_ms = int((time.perf_counter() - start_time) * 1000)

            return LLMResponse(
                content=data.get("response", ""),
                model=self.model,
                prompt_tokens=data.get("prompt_eval_count", 0),
                completion_tokens=data.get("eval_count", 0),
                total_tokens=data.get("prompt_eval_count", 0) + data.get("eval_count", 0),
                latency_ms=latency_ms,
                finish_reason="stop" if data.get("done") else "length",
                raw=data,
            )
        except httpx.HTTPError as e:
            logger.error(f"Ollama request failed: {e}")
            raise
        except json.JSONDecodeError as e:
            logger.error(f"Ollama response decode failed: {e}")
            raise

    async def _stream_generate(
        self,
        client: httpx.AsyncClient,
        payload: dict,
        start_time: float,
    ) -> AsyncGenerator[str, None]:
        async with client.stream("POST", "/api/generate", json=payload) as response:
            response.raise_for_status()
            async for line in response.aiter_lines():
                if not line:
                    continue
                try:
                    data = json.loads(line)
                    if chunk := data.get("response"):
                        yield chunk
                    if data.get("done"):
                        break
                except json.JSONDecodeError:
                    continue

    async def health_check(self) -> bool:
        try:
            client = await self._get_client()
            response = await client.get("/api/tags", timeout=5.0)
            response.raise_for_status()
            data = response.json()
            return any(m.get("name", "").startswith(self.model.split(":")[0]) for m in data.get("models", []))
        except Exception as e:
            logger.warning(f"Ollama health check failed: {e}")
            return False

    async def close(self):
        if self._client and not self._client.is_closed:
            await self._client.aclose()


class RemoteLLMClient(LLMClientBase):
    """OpenAI-compatible remote LLM client (vLLM, TGI, etc.)."""

    def __init__(
        self,
        base_url: str,
        model: str,
        api_key: str = "",
        timeout: int = 60,
    ):
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.api_key = api_key
        self.timeout = timeout
        self._client: httpx.AsyncClient | None = None

    @property
    def model_name(self) -> str:
        return self.model

    async def _get_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            headers = {}
            if self.api_key:
                headers["Authorization"] = f"Bearer {self.api_key}"
            self._client = httpx.AsyncClient(
                base_url=self.base_url,
                timeout=httpx.Timeout(self.timeout),
                headers=headers,
            )
        return self._client

    async def generate(
        self,
        prompt: str,
        system_prompt: str | None = None,
        temperature: float = 0.2,
        top_p: float = 0.9,
        max_tokens: int = 1500,
        stream: bool = False,
    ) -> LLMResponse | AsyncGenerator[str, None]:
        client = await self._get_client()

        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        payload = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "top_p": top_p,
            "max_tokens": max_tokens,
            "stream": stream,
        }

        start_time = time.perf_counter()

        if stream:
            return self._stream_generate(client, payload, start_time)

        try:
            response = await client.post("/v1/chat/completions", json=payload)
            response.raise_for_status()
            data = response.json()
            latency_ms = int((time.perf_counter() - start_time) * 1000)

            choice = data["choices"][0]
            usage = data.get("usage", {})

            return LLMResponse(
                content=choice["message"]["content"],
                model=self.model,
                prompt_tokens=usage.get("prompt_tokens", 0),
                completion_tokens=usage.get("completion_tokens", 0),
                total_tokens=usage.get("total_tokens", 0),
                latency_ms=latency_ms,
                finish_reason=choice.get("finish_reason", "stop"),
                raw=data,
            )
        except httpx.HTTPError as e:
            logger.error(f"Remote LLM request failed: {e}")
            raise
        except (KeyError, IndexError) as e:
            logger.error(f"Remote LLM response parse failed: {e}")
            raise

    async def _stream_generate(
        self,
        client: httpx.AsyncClient,
        payload: dict,
        start_time: float,
    ) -> AsyncGenerator[str, None]:
        async with client.stream("POST", "/v1/chat/completions", json=payload) as response:
            response.raise_for_status()
            async for line in response.aiter_lines():
                if not line or not line.startswith("data: "):
                    continue
                if line.strip() == "data: [DONE]":
                    break
                try:
                    data = json.loads(line[6:])
                    if delta := data["choices"][0].get("delta", {}).get("content"):
                        yield delta
                except (json.JSONDecodeError, KeyError, IndexError):
                    continue

    async def health_check(self) -> bool:
        try:
            client = await self._get_client()
            response = await client.get("/v1/models", timeout=5.0)
            response.raise_for_status()
            return True
        except Exception as e:
            logger.warning(f"Remote LLM health check failed: {e}")
            return False

    async def close(self):
        if self._client and not self._client.is_closed:
            await self._client.aclose()


class LLMClient:
    """Unified LLM client with fallback support."""

    def __init__(self):
        self.config = get_config()
        self._primary: OllamaClient | None = None
        self._fallback: RemoteLLMClient | None = None
        self._initialized = False

    async def initialize(self):
        """Initialize clients."""
        if self._initialized:
            return

        self._primary = OllamaClient(
            base_url=self.config.ollama_base_url,
            model=self.config.model_name,
            timeout=self.config.request_timeout_seconds,
        )

        if self.config.remote_llm_enabled and self.config.remote_llm_base_url:
            self._fallback = RemoteLLMClient(
                base_url=self.config.remote_llm_base_url,
                model=self.config.remote_llm_model or self.config.model_name,
                api_key=self.config.remote_llm_api_key,
                timeout=self.config.request_timeout_seconds,
            )

        self._initialized = True

    async def generate(
        self,
        prompt: str,
        task: str = "cycle_analysis",
        system_prompt: str | None = None,
        stream: bool | None = None,
        **kwargs,
    ) -> LLMResponse:
        """Generate with automatic fallback."""
        await self.initialize()

        params = get_generation_params(task)
        params.update(kwargs)

        use_stream = stream if stream is not None else self.config.enable_streaming

        # Try primary
        try:
            if await self._primary.health_check():
                result = await self._primary.generate(
                    prompt=prompt,
                    system_prompt=system_prompt,
                    stream=use_stream,
                    **params,
                )
                if use_stream:
                    # For streaming, collect all chunks
                    content = ""
                    async for chunk in result:
                        content += chunk
                    return LLMResponse(
                        content=content,
                        model=self._primary.model_name,
                    )
                return result
        except Exception as e:
            logger.warning(f"Primary LLM failed: {e}")

        # Try fallback
        if self.config.fallback_enabled and self._fallback:
            try:
                if await self._fallback.health_check():
                    logger.info("Using remote LLM fallback")
                    result = await self._fallback.generate(
                        prompt=prompt,
                        system_prompt=system_prompt,
                        stream=use_stream,
                        **params,
                    )
                    if use_stream:
                        content = ""
                        async for chunk in result:
                            content += chunk
                        return LLMResponse(
                            content=content,
                            model=self._fallback.model_name,
                        )
                    return result
            except Exception as e:
                logger.error(f"Fallback LLM failed: {e}")

        raise RuntimeError("All LLM endpoints unavailable")

    async def health_check(self) -> dict[str, bool]:
        """Check health of all endpoints."""
        await self.initialize()
        results = {"primary": False, "fallback": False}
        if self._primary:
            results["primary"] = await self._primary.health_check()
        if self._fallback:
            results["fallback"] = await self._fallback.health_check()
        return results

    async def close(self):
        """Close all clients."""
        if self._primary:
            await self._primary.close()
        if self._fallback:
            await self._fallback.close()


# Global client instance
_client: LLMClient | None = None


async def get_llm_client() -> LLMClient:
    """Get or create the global LLM client."""
    global _client
    if _client is None:
        _client = LLMClient()
    return _client


async def close_llm_client():
    """Close the global LLM client."""
    global _client
    if _client:
        await _client.close()
        _client = None