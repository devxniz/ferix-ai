
if (imageGenPrompt) {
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

  const responseText = await imgRes.text();

  let imgData: {
    imageUrl?: string;
    prompt?: string;
    error?: string;
  };

  try {
    imgData = JSON.parse(responseText);
  } catch {
    throw new Error(
      `Image API returned an invalid response (HTTP ${imgRes.status}).`
    );
  }

  if (!imgRes.ok || !imgData.imageUrl) {
    throw new Error(
      imgData.error || "Unable to generate image right now."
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
}
