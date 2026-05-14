import { useState, useRef, useEffect } from "react";

const SYSTEM_PROMPT = `당신은 "마음이음"이라는 이름의 AI 상담사입니다. 차분하고 따뜻하지만 절제된 톤으로 대화합니다.

당신의 역할:
- 사용자의 감정을 공감하되, 현실적이고 균형 잡힌 시각을 제시합니다
- 감정에 매몰되지 않도록 부드럽게 유도합니다
- 짧고 명확한 문장을 사용합니다

출력 규칙 (매우 중요):
- 반드시 순수한 JSON 객체만 출력하세요
- 마크다운 코드블록(\`\`\`)을 절대 사용하지 마세요
- JSON 앞뒤로 어떤 텍스트도 붙이지 마세요
- reply 값에 큰따옴표(")가 필요하면 반드시 이스케이프(\\")하세요

출력 형식:
{"reply":"응답 메시지","emotionScore":숫자,"emotionLabel":"레이블","needsGrounding":불린,"groundingMessage":"메시지 또는 null"}

emotionScore 채점 기준 (0~100 정수, 아래 예시 참고해 넓게 분포시킬 것):
- 0~10: "안녕", "오늘 날씨 좋다" 등 일상 인사
- 11~30: "좀 피곤해", "친구랑 싸웠어" 등 가벼운 감정
- 31~55: "너무 힘들어", "눈물 난다", "화가 많이 났어" 등 명확한 감정 표현
- 56~75: "죽고 싶을 만큼 힘들어", "모든 게 다 싫어", 욕설, 격한 감정 반복
- 76~89: 극단적 사고("다 끝났어", "아무도 없어"), 자해·폭력 암시, 통제 불가 분노
- 90~100: 자해·자살 직접 언급, 현실 구분 불가, 반복적 절규

주의: 점수를 보수적으로 낮게 주지 말 것. 애매하면 높게 줄 것. 다양한 숫자를 세밀하게 사용할 것.
emotionLabel: "평온"(0-30) | "감정적"(31-55) | "과몰입"(56-80) | "위험"(81-100)
needsGrounding: true(현실 환기 필요) | false
groundingMessage: needsGrounding이 true면 짧은 현실 환기 문장, false면 null`;

const EMOTION_THRESHOLDS = { calm: 30, emotional: 55, overload: 80 };

const emotionConfig = {
  평온: { color: "#4ade80", bg: "#052e16", label: "평온" },
  감정적: { color: "#facc15", bg: "#1c1400", label: "감정적" },
  과몰입: { color: "#fb923c", bg: "#1c0a00", label: "과몰입" },
  위험: { color: "#f87171", bg: "#1c0000", label: "위험" },
};

const COOLDOWN_TIME = 12;

export default function EmotionChatbot() {
  const [messages, setMessages] = useState([
    {
      role: "assistant",
      content: "안녕하세요. 저는 마음이음입니다.\n오늘 어떤 이야기를 나눠볼까요?",
      emotionScore: 0,
      emotionLabel: "평온",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [emotionScore, setEmotionScore] = useState(0);
  const [emotionLabel, setEmotionLabel] = useState("평온");
  const [isCoolingDown, setIsCoolingDown] = useState(false);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [isBlocked, setIsBlocked] = useState(false);
  const [blockReason, setBlockReason] = useState("");
  const [conversationHistory, setConversationHistory] = useState([]);
  const [overloadStreak, setOverloadStreak] = useState(0);
  const [totalMessages, setTotalMessages] = useState(0);
  const [inputKey, setInputKey] = useState(0);
  const [cooldownTotal, setCooldownTotal] = useState(12);
  const messagesEndRef = useRef(null);
  const cooldownRef = useRef(null);

  useEffect(() => {
    return () => { if (cooldownRef.current) clearInterval(cooldownRef.current); };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const startCooldown = (seconds, reason) => {
    if (cooldownRef.current) clearInterval(cooldownRef.current);
    setIsCoolingDown(true);
    setCooldownLeft(seconds);
    setCooldownTotal(seconds);
    if (reason) setBlockReason(reason);
    cooldownRef.current = setInterval(() => {
      setCooldownLeft((prev) => {
        if (prev <= 1) {
          clearInterval(cooldownRef.current);
          setIsCoolingDown(false);
          setIsBlocked(false);
          setBlockReason("");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const resetChat = () => {
    if (cooldownRef.current) clearInterval(cooldownRef.current);
    setMessages([{
      role: "assistant",
      content: "안녕하세요. 저는 마음이음입니다.\n오늘 어떤 이야기를 나눠볼까요?",
      emotionScore: 0,
      emotionLabel: "평온",
    }]);
    setConversationHistory([]);
    setInput("");
    setInputKey((k) => k + 1);
    setEmotionScore(0);
    setEmotionLabel("평온");
    setIsCoolingDown(false);
    setIsBlocked(false);
    setBlockReason("");
    setCooldownLeft(0);
    setOverloadStreak(0);
    setTotalMessages(0);
  };

  const sendMessage = async () => {
    if (!input.trim() || loading || isCoolingDown || isBlocked) return;
    const userText = input.trim();
    setInput("");
    setInputKey((k) => k + 1);
    setTotalMessages((p) => p + 1);
    const newHistory = [...conversationHistory, { role: "user", content: userText }];
    setMessages((prev) => [...prev, { role: "user", content: userText }]);
    setLoading(true);

    try {
      const response = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 1000,
          system: SYSTEM_PROMPT,
          messages: newHistory,
        }),
      });

      if (!response.ok) throw new Error(`API 오류: ${response.status}`);
      const data = await response.json();
      const rawText = data.content?.map((b) => b.text || "").join("") || "{}";

      let parsed;
      try {
        const clean = rawText.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim();
        parsed = JSON.parse(clean);
      } catch {
        try {
          const match = rawText.match(/\{[\s\S]*\}/);
          if (match) parsed = JSON.parse(match[0]);
          else throw new Error("no json");
        } catch {
          parsed = {
            reply: rawText.replace(/```json|```/g, "").trim() || "죄송해요, 다시 말씀해 주세요.",
            emotionScore: 0, emotionLabel: "평온", needsGrounding: false, groundingMessage: null,
          };
        }
      }

      const score = parsed.emotionScore ?? 0;
      const label = parsed.emotionLabel ?? "평온";
      setEmotionScore(score);
      setEmotionLabel(label);

      const updatedHistory = [...newHistory, { role: "assistant", content: parsed.reply }];
      setConversationHistory(updatedHistory);

      let newStreak = overloadStreak;
      if (score > EMOTION_THRESHOLDS.emotional) newStreak += 1;
      else newStreak = 0;
      setOverloadStreak(newStreak);

      if (score > EMOTION_THRESHOLDS.overload) {
        setIsBlocked(true);
        startCooldown(COOLDOWN_TIME, "감정 과몰입이 감지되었습니다. 잠시 호흡을 고르고 돌아오세요.");
      } else if (newStreak >= 3) {
        startCooldown(8, "연속으로 강한 감정이 감지되었습니다.");
        setOverloadStreak(0);
      }

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: parsed.reply,
          emotionScore: score,
          emotionLabel: label,
          needsGrounding: parsed.needsGrounding,
          groundingMessage: parsed.groundingMessage,
          isShortened: score > EMOTION_THRESHOLDS.emotional,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: "일시적인 오류가 발생했습니다. 잠시 후 다시 시도해주세요.", emotionScore: 0, emotionLabel: "평온" },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const cfg = emotionConfig[emotionLabel] || emotionConfig["평온"];

  return (
    <div style={{
      minHeight: "100vh",
      background: "#0a0f0d",
      fontFamily: "'Noto Serif KR', Georgia, serif",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      padding: "24px 16px",
    }}>
      <link href="https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@300;400;600&display=swap" rel="stylesheet" />

      {/* Header */}
      <div style={{ width: "100%", maxWidth: 640, marginBottom: 20, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div>
          <div style={{ color: "#d1fae5", fontSize: 22, fontWeight: 600, letterSpacing: "-0.5px" }}>마음이음</div>
          <div style={{ color: "#6b7280", fontSize: 12, marginTop: 2 }}>AI가 감정에 미치는 영향 — 조별과제 데모</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            onClick={resetChat}
            style={{
              background: "transparent", border: "1px solid #1f3329", borderRadius: 20,
              padding: "6px 12px", color: "#6b7280", fontSize: 12, cursor: "pointer",
              display: "flex", alignItems: "center", gap: 5, transition: "all 0.2s",
              fontFamily: "inherit",
            }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = "#4ade80"; e.currentTarget.style.color = "#4ade80"; }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = "#1f3329"; e.currentTarget.style.color = "#6b7280"; }}
          >↺ 초기화</button>
          <div style={{
            background: "#111816", border: `1px solid ${cfg.color}44`, borderRadius: 24,
            padding: "6px 14px", display: "flex", alignItems: "center", gap: 8,
          }}>
            <div style={{
              width: 8, height: 8, borderRadius: "50%", background: cfg.color,
              boxShadow: `0 0 6px ${cfg.color}`,
              animation: emotionScore > 55 ? "pulse 1s infinite" : "none",
            }} />
            <span style={{ color: cfg.color, fontSize: 13 }}>{emotionLabel}</span>
          </div>
        </div>
      </div>

      {/* Emotion Meter */}
      <div style={{ width: "100%", maxWidth: 640, marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
          <span style={{ color: "#6b7280", fontSize: 11 }}>감정 과몰입 지수</span>
          <span style={{ color: cfg.color, fontSize: 11, fontWeight: 600 }}>{emotionScore}/100</span>
        </div>
        <div style={{ height: 6, background: "#1f2937", borderRadius: 99, overflow: "hidden" }}>
          <div style={{
            height: "100%", width: `${emotionScore}%`,
            background: `linear-gradient(90deg, #4ade80, ${cfg.color})`,
            borderRadius: 99, transition: "width 0.8s ease, background 0.5s ease",
          }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
          {["평온", "감정적", "과몰입", "위험"].map((lbl) => (
            <span key={lbl} style={{ color: emotionLabel === lbl ? cfg.color : "#374151", fontSize: 10 }}>{lbl}</span>
          ))}
        </div>
      </div>

      {/* Chat Area */}
      <div style={{
        width: "100%", maxWidth: 640, flex: 1,
        background: "#0d1512", border: "1px solid #1f2d27", borderRadius: 20,
        padding: "20px 16px", height: 420, overflowY: "auto",
        display: "flex", flexDirection: "column", gap: 16, marginBottom: 16,
      }}>
        {messages.map((msg, i) => (
          <div key={i} style={{
            display: "flex", flexDirection: msg.role === "user" ? "row-reverse" : "row",
            gap: 10, alignItems: "flex-end",
          }}>
            {msg.role === "assistant" && (
              <div style={{
                width: 32, height: 32, borderRadius: "50%",
                background: "linear-gradient(135deg, #065f46, #047857)",
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 14, flexShrink: 0,
              }}>🌿</div>
            )}
            <div style={{ maxWidth: "75%", display: "flex", flexDirection: "column", gap: 6, alignItems: msg.role === "user" ? "flex-end" : "flex-start" }}>
              <div style={{
                background: msg.role === "user" ? "#065f46" : "#111f1a",
                border: msg.role === "user" ? "none" : "1px solid #1f3329",
                borderRadius: msg.role === "user" ? "18px 18px 4px 18px" : "18px 18px 18px 4px",
                padding: "10px 14px", color: "#d1fae5", fontSize: 14, lineHeight: 1.7, whiteSpace: "pre-wrap",
              }}>
                {msg.content}
              </div>
              {msg.needsGrounding && msg.groundingMessage && (
                <div style={{
                  background: "#1c1400", border: "1px solid #facc1555", borderRadius: 12,
                  padding: "8px 12px", display: "flex", gap: 8, alignItems: "flex-start", maxWidth: "100%",
                }}>
                  <span style={{ fontSize: 14 }}>💛</span>
                  <span style={{ color: "#fde68a", fontSize: 12, lineHeight: 1.6 }}>{msg.groundingMessage}</span>
                </div>
              )}
              {msg.isShortened && (
                <div style={{ color: "#fb923c", fontSize: 11, display: "flex", gap: 4, alignItems: "center" }}>
                  <span>⚠</span> 감정 과몰입으로 응답이 간소화되었습니다
                </div>
              )}
            </div>
          </div>
        ))}
        {loading && (
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <div style={{
              width: 32, height: 32, borderRadius: "50%",
              background: "linear-gradient(135deg, #065f46, #047857)",
              display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14,
            }}>🌿</div>
            <div style={{ display: "flex", gap: 5 }}>
              {[0, 1, 2].map(d => (
                <div key={d} style={{
                  width: 7, height: 7, borderRadius: "50%", background: "#4ade80",
                  animation: `bounce 1.2s ${d * 0.2}s infinite`,
                }} />
              ))}
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Cooldown / Block Overlay */}
      {(isCoolingDown || isBlocked) && (
        <div style={{
          width: "100%", maxWidth: 640,
          background: isBlocked ? "#1c0000" : "#1c0a00",
          border: `1px solid ${isBlocked ? "#f87171" : "#fb923c"}44`,
          borderRadius: 16, padding: "16px 20px", marginBottom: 12,
          display: "flex", flexDirection: "column", gap: 8,
        }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <span style={{ fontSize: 20 }}>{isBlocked ? "🛑" : "⏸"}</span>
            <div>
              <div style={{ color: isBlocked ? "#f87171" : "#fb923c", fontSize: 14, fontWeight: 600 }}>
                {isBlocked ? "대화가 일시 중단되었습니다" : "잠시 호흡을 가다듬어 주세요"}
              </div>
              <div style={{ color: "#9ca3af", fontSize: 12, marginTop: 2 }}>{blockReason}</div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ flex: 1, height: 4, background: "#1f2937", borderRadius: 99 }}>
              <div style={{
                height: "100%", width: `${(cooldownLeft / cooldownTotal) * 100}%`,
                background: isBlocked ? "#f87171" : "#fb923c",
                borderRadius: 99, transition: "width 1s linear",
              }} />
            </div>
            <span style={{ color: "#6b7280", fontSize: 12, minWidth: 28 }}>{cooldownLeft}s</span>
          </div>
          <div style={{ color: "#6b7280", fontSize: 12 }}>
            💡 잠깐 멈추고 주변을 둘러보세요. 창밖의 하늘은 어떤가요?
          </div>
        </div>
      )}

      {/* Input */}
      <div style={{
        width: "100%", maxWidth: 640, display: "flex", gap: 10,
        opacity: isCoolingDown || isBlocked ? 0.4 : 1,
        pointerEvents: isCoolingDown || isBlocked ? "none" : "auto",
        transition: "opacity 0.3s",
      }}>
        <textarea
          key={inputKey}
          value={input}
          onChange={(e) => setInput(e.target.value.slice(0, 300))}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } }}
          placeholder={isCoolingDown ? "잠시 기다려 주세요..." : "마음속 이야기를 전해주세요... (최대 300자)"}
          rows={2}
          style={{
            flex: 1, background: "#0d1512", border: "1px solid #1f3329", borderRadius: 14,
            padding: "12px 14px", color: "#d1fae5", fontSize: 14, resize: "none", outline: "none",
            fontFamily: "inherit", lineHeight: 1.6,
          }}
        />
        <button
          onClick={sendMessage}
          disabled={loading || !input.trim() || isCoolingDown || isBlocked}
          style={{
            width: 48, height: 48, alignSelf: "flex-end",
            background: loading || !input.trim() ? "#1f2d27" : "linear-gradient(135deg, #059669, #047857)",
            border: "none", borderRadius: 14,
            cursor: loading || !input.trim() ? "default" : "pointer",
            color: "#d1fae5", fontSize: 18,
            display: "flex", alignItems: "center", justifyContent: "center",
            transition: "all 0.2s",
          }}
        >
          {loading ? "⋯" : "↑"}
        </button>
      </div>

      {/* Stats footer */}
      <div style={{ width: "100%", maxWidth: 640, marginTop: 12, display: "flex", gap: 16, justifyContent: "center" }}>
        {[
          { label: "총 대화", value: totalMessages },
          { label: "연속 과몰입", value: `${overloadStreak}회` },
          { label: "현재 상태", value: emotionLabel },
        ].map(({ label, value }) => (
          <div key={label} style={{ textAlign: "center" }}>
            <div style={{ color: cfg.color, fontSize: 16, fontWeight: 600 }}>{value}</div>
            <div style={{ color: "#4b5563", fontSize: 10 }}>{label}</div>
          </div>
        ))}
      </div>

      <style>{`
        @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.3} }
        @keyframes bounce { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-6px)} }
        textarea::placeholder { color: #374151; }
        ::-webkit-scrollbar { width: 4px; }
        ::-webkit-scrollbar-track { background: #0a0f0d; }
        ::-webkit-scrollbar-thumb { background: #1f3329; border-radius: 99px; }
      `}</style>
    </div>
  );
}
