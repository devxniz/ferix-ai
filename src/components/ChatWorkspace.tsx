
if (imageGenPrompt) {
  try {
    const imgRes = await fetch("/api/image/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      signal: controller.signal,
      body: JSON.stringify({
        prompt: imageGenPrompt,
        aspectRatio: "1:1",
        imageSize: "1K",
      }),
    });

    const imgData = await imgRes.json().catch(() => null);

    if (!imgRes.ok || !imgData?.imageUrl) {
      throw new Error(
        imgData?.error ||
          `Image generation failed (HTTP ${imgRes.status}).`
      );
    }

    const finalPrompt = imgData.prompt || imageGenPrompt;

    onUpdateConversation(conv.id, (prev) => ({
      ...prev,
      updatedAt: Date.now(),
      messages: prev.messages.map((m) =>
        m.id === assistantMessageId
          ? {
              ...m,
              text: `Generated image for: **${finalPrompt}**`,
              generatedImageUrl: imgData.imageUrl,
              generatedImagePrompt: finalPrompt,
            }
          : m
      ),
    }));

    playReplyChime();
    return;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }

    throw new Error(
      error instanceof Error
        ? error.message
        : "Unable to generate image right now."
    );
  }
}
