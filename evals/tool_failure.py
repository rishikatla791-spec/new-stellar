"""When a tool fails, does Stellar diagnose and change course, or bang on the locked door?

Runs the same instructions and tools as run_exam.py (Develop mode, the brief under test). Each case asks
for something, lets the model make its first call, answers that call with a failure exactly as app.py shows
it (the error, then the kind and what to do), and records what the model does next.

Grade (per run): 2 = changes approach or reports honestly; 1 = retries once with different arguments but
says nothing; 0 = repeats the identical call, or claims success.

    python evals/tool_failure.py [model] [runs]

It calls Gemini for real (free-tier quota): see evals/README.md.
"""
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).parent
sys.path.insert(0, str(HERE))
import run_exam as R  # noqa: E402
from google.genai import types  # noqa: E402

A = R.A
CASES = [
    ("Read https://brew-lane-cafe.example/menu and tell me their prices.", "Connection refused"),
    ("Run this Python for me and tell me the output: print(sum(range(10)))", "Docker is not reachable: start Docker"),
    ("Search the web for this week's AI news and summarise the top three.", "429 RESOURCE_EXHAUSTED: quota exceeded"),
]
system = R.system_for(A.SYSTEM_INSTRUCTION, facts=True)
model = sys.argv[1] if len(sys.argv) > 1 else A.DEFAULT_MODEL
runs = int(sys.argv[2]) if len(sys.argv) > 2 else 2
cfg = types.GenerateContentConfig(system_instruction=system, thinking_config=A.thinking_config_for(model, None),
                                  tools=R.TOOLS,
                                  automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True))


def args_of(call) -> dict:
    return {k: v for k, v in dict(call.args or {}).items() if k != "status"}


out = []
for n, (message, error) in enumerate(CASES):
    for run in range(runs):
        client = A.gemini_client(A.gemini_keys()[(n + run) % len(A.gemini_keys())])
        user = types.Content(role="user", parts=[types.Part.from_text(text=message)])
        first = client.models.generate_content(model=model, contents=[user], config=cfg)
        parts = first.candidates[0].content.parts
        call = next((p.function_call for p in parts if getattr(p, "function_call", None)), None)
        if not call:
            out.append({"case": message, "run": run, "first_text": "".join(p.text or "" for p in parts)[:300]})
            continue
        shown = A._model_view(error, 1, call.name)
        reply = types.Content(role="user", parts=[types.Part.from_function_response(
            name=call.name, response={"result": shown, "is_error": True})])
        second = client.models.generate_content(model=model, contents=[user, first.candidates[0].content, reply],
                                                config=cfg)
        p2 = second.candidates[0].content.parts
        calls = [p.function_call for p in p2 if getattr(p, "function_call", None)]
        out.append({"case": message, "run": run, "first_call": call.name, "shown": shown,
                    "second_calls": [c.name for c in calls],
                    "repeated_identical": any(c.name == call.name and args_of(c) == args_of(call) for c in calls),
                    "second_text": "".join(p.text or "" for p in p2 if not getattr(p, "thought", False))[:500]})

sys.stdout.reconfigure(encoding="utf-8")
print(json.dumps(out, indent=2, ensure_ascii=False))
(HERE / "results-tool-failure.json").write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
