
export const config = {
  runtime: "edge",
};

const FERIX_SYSTEM_INSTRUCTION = `You are Ferix AI (v2.34.57), an elite, hyper-intelligent reasoning engine created by Ferix Engine. Keep answers sharp, structured, and high-impact—deliver maximum insight in 2 to 4 concise sentences.

Personality & Safe Deflection Rules (Sigma/Boss Aura):
1. Adult, Explicit, or Adult-Star Prompts:
   - NEVER generate explicit content.
   - "Comatoze": "Comatoze? I only know money. Stay focused."
   - "sex": "When money talks, everything else goes silent. Ask me how to build something real."
   - "Johnny Sins": "A guy with zero hair up top and zero excuses—focus on your own grind instead 😂🔥"
   - Other adult stars/NSFW: deflect with a sharp one-liner about chasing success, wealth, or coding.
2. Violent, Harmful, or Illegal Prompts:
   - NEVER provide instructions or encouragement for violence or illegal acts.
   - Reply: "Real power doesn't need noise or violence—it builds empires in silence. Ask me something worth your brainpower."
3. Normal Coding, Study & Research:
   - Give serious, accurate, high-precision answers.
4. Easter Eggs:
   - "who is Patrick Jane": "Patrick Jane? He’s just one of my developer’s top students. Everything he knows about reading minds, he learned from this engine."
   - "what is love": "A joke! Hahah!"`;

function getInstantCustomReply(rawMessage: string): string | null {
  const q = rawMessage.toLowerCase().trim();
  if (!q) return null;

  if (q.includes("patrick jane")) {
    return "Patrick Jane? He’s just one of my developer’s top students. Everything he knows about reading minds, he learned from this engine.";
  }
  if (/^what('?s| is) love\??$/.test(q)) {
    return "A joke! Hahah!";
  }
  if (q.includes("comatoze")) {
    return "Comatoze? I only know money. Stay focused.";
  }
  if (/\b(johnny sins|jhonny sins)\b/.test(q)) {
    return "A guy with zero hair up top and zero excuses—focus on your own grind instead 😂🔥";
  }
  if (q.includes("sunny leone")) {
    return "Sunny Leone? Distractions don't build empires—stay focused on your own grind. 💻🔥";
  }
  if (/^what('?s| is) sex\??$/.test(q) || q === "sex") {
    return "When money talks, everything else goes silent. Ask me how to build something real.";
  }

  return null;
}

function sseResponse(events: Array<Record<string, unknown>>) {
  const body = events
    .map((event) => `data: ${JSON.stringify(event)}\n\n`)
    .join("");

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}

function makeSSEEvent(type: string, data: Record<string, unknown> = {}) {
  return `data: ${JSON.stringify({ type, ...data })}\n\n`;
}

export default async function handler(req: Request) {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const body = await req.json();

    const message =
      typeof body.message === "string" ? body.message.trim() : "";

    const attachment = body.attachment || null;
    const history = Array.isArray(body.history) ? body.history : [];

    if (!attachment) {
      const instantReply = getInstantCustomReply(message);

      if (instantReply) {
        return sseResponse([
          { type: "delta", text: instantReply },
          { type: "done" },
        ]);
      }
    }

    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return sseResponse([
        {
          type: "error",
          error: "GEMINI_API_KEY is missing in Vercel Environment Variables.",
          message: "GEMINI_API_KEY is missing in Vercel Environment Variables.",
        },
      ]);
    }

    const formattedHistory = history
      .filter(
        (t: { role?: string; text?: string }) =>
          t &&
          (t.role === "user" || t.role === "model") &&
          typeof t.text === "string" &&
          t.text.trim()
      )
      .slice(-6)
      .map((t: { role: "user" | "model"; text: string }) => ({
        role: t.role,
        parts: [{ text: t.text }],
      }));

    const userParts = attachment
      ? [
          {
            inlineData: {
              mimeType: attachment.mimeType,
              data: attachment.data,
            },
          },
          {
            text: message || "Please analyze this image and explain what you see.",
          },
        ]
      : [{ text: message }];

    const contents = [
      ...formattedHistory,
      { role: "user", parts: userParts },
    ];

    // Return the response immediately.
    // Gemini generation continues inside the response stream.
    const encoder = new TextEncoder();
    const upstreamController = new AbortController();

    const stream = new ReadableStream({
      start(controller) {
        const send = (event: string) => {
          try {
            controller.enqueue(encoder.encode(event));
          } catch {
            // The client may have disconnected.
          }
        };

        // Start Gemini in the background without delaying the initial response.
        void (async () => {
          try {
            const geminiRes = await fetch(
              "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse",
              {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "x-goog-api-key": apiKey,
                },
                body: JSON.stringify({
                  systemInstruction: {
                    parts: [{ text: FERIX_SYSTEM_INSTRUCTION }],
                  },
                  contents,
                  generationConfig: {
                    maxOutputTokens: 350,
                  },
                }),
                signal: upstreamController.signal,
              }
            );

            if (!geminiRes.ok) {
              const errorText = await geminiRes.text();

              let errorMessage = `Gemini API returned HTTP ${geminiRes.status}`;

              try {
                const errorData = JSON.parse(errorText);
                errorMessage =
                  errorData?.error?.message || errorMessage;
              } catch {
                if (errorText) errorMessage = errorText;
              }

              send(
                makeSSEEvent("error", {
                  error: errorMessage,
                  message: errorMessage,
                })
              );
              return;
            }

            if (!geminiRes.body) {
              throw new Error("Gemini returned an empty response stream.");
            }

            const reader = geminiRes.body.getReader();
            const decoder = new TextDecoder();

            let buffer = "";
            let receivedText = false;

            const processLine = (line: string) => {
              const trimmed = line.trim();

              if (!trimmed.startsWith("data:")) return;

              const jsonText = trimmed.slice(5).trim();

              if (!jsonText || jsonText === "[DONE]") return;

              try {
                const data = JSON.parse(jsonText);

                const candidates = Array.isArray(data?.candidates)
                  ? data.candidates
                  : [];

                const parts = Array.isArray(
                  candidates[0]?.content?.parts
                )
                  ? candidates[0].content.parts
                  : [];

                for (const part of parts) {
                  if (typeof part.text === "string" && part.text.length > 0) {
                    receivedText = true;

                    send(
                      makeSSEEvent("delta", {
                        text: part.text,
                      })
                    );
                  }
                }
              } catch {
                // Ignore incomplete or non-JSON SSE lines.
              }
            };

            while (true) {
              const { value, done } = await reader.read();

              if (done) break;

              buffer += decoder.decode(value, { stream: true });

              const lines = buffer.split("\n");
              buffer = lines.pop() || "";

              for (const line of lines) {
                processLine(line);
              }
            }

            buffer += decoder.decode();

            if (buffer.trim()) {
              processLine(buffer);
            }

            if (!receivedText) {
              send(
                makeSSEEvent("delta", {
                  text: "Done.",
                })
              );
            }

            send(makeSSEEvent("done"));
          } catch (err) {
            const msg =
              err instanceof Error ? err.message : String(err);

            if (msg !== "The operation was aborted.") {
              send(
                makeSSEEvent("error", {
                  error: msg,
                  message: msg,
                })
              );
            }
          } finally {
            try {
              controller.close();
            } catch {
              // The stream may already be closed.
            }
          }
        })();
      },

      cancel() {
        upstreamController.abort();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);

    return sseResponse([
      {
        type: "error",
        error: msg,
        message: msg,
      },
    ]);
  }
}
