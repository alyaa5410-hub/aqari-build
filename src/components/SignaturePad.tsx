import React, { useRef, useState, useCallback, useMemo } from "react";
import { View, Text, Pressable, StyleSheet, PanResponder } from "react-native";
import Svg, { Path } from "react-native-svg";
import { colors, spacing, radius } from "../theme/tokens";
import { useT } from "../lib/i18n";
import { useIsArabic } from "../lib/language";

type Point = { x: number; y: number };

function pathOf(strokes: Point[][]): string {
  return strokes
    .filter((s) => s.length > 0)
    .map((s) => {
      const pts = s.length === 1 ? [s[0], { x: s[0].x + 1, y: s[0].y + 1 }] : s;
      return pts.map((p, i) => `${i === 0 ? "M" : "L"}${Math.round(p.x)},${Math.round(p.y)}`).join(" ");
    })
    .join(" ");
}

/**
 * لوحة رسم توقيع يدوي على الشاشة (رد فعل اللمس/الفأرة) تُخرج بيانات مسار SVG
 * (M…L…) تُحفظ في contract_signatures.signature_data وتُعرض في العقد النهائي.
 * من لا يملك قلمًا/شاشة لمسًا يختار مسار "كتابة الاسم" البديل في الشاشة.
 */
export function SignaturePad({
  onChange,
  height = 180,
  padColor = "#1B3A4B",
}: {
  onChange?: (path: string) => void;
  height?: number;
  padColor?: string;
}) {
  const t = useT();
  const isArabic = useIsArabic();
  const styles = useMemo(() => createStyles(isArabic), [isArabic]);
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const strokesRef = useRef<Point[][]>([]);
  const currentRef = useRef<Point[]>([]);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const beginStroke = useCallback((x: number, y: number) => {
    currentRef.current = [{ x: Math.max(0, x), y: Math.max(0, y) }];
    strokesRef.current.push([...currentRef.current]);
    setStrokes(strokesRef.current.map((s) => [...s]));
  }, []);

  const extendStroke = useCallback((x: number, y: number) => {
    if (x < 0 || y < 0 || y > height) return;
    currentRef.current.push({ x, y });
    strokesRef.current[strokesRef.current.length - 1] = [...currentRef.current];
    setStrokes(strokesRef.current.map((s) => [...s]));
  }, [height]);

  const endStroke = useCallback(() => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current = strokesRef.current.map((s) => [...s]);
    onChangeRef.current?.(pathOf(strokesRef.current));
  }, []);

  const clear = useCallback(() => {
    currentRef.current = [];
    strokesRef.current = [];
    setStrokes([]);
    onChangeRef.current?.("");
  }, []);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        const { locationX, locationY } = evt.nativeEvent as any;
        beginStroke(locationX, locationY);
      },
      onPanResponderMove: (evt) => {
        const { locationX, locationY } = evt.nativeEvent as any;
        extendStroke(locationX, locationY);
      },
      onPanResponderRelease: endStroke,
      onPanResponderTerminate: endStroke,
    })
  ).current;

  return (
    <View style={styles.block}>
      <View style={[styles.pad, { height }]} {...panResponder.panHandlers}>
        <Svg width="100%" height={height}>
          <Path
            d={pathOf(strokes)}
            stroke={padColor}
            strokeWidth={2.5}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
        {strokes.length === 0 && <Text style={styles.placeholder}>{t("signaturepad.placeholder")}</Text>}
      </View>
      <View style={styles.toolbar}>
        <Text style={styles.hint}>{t("signaturepad.hint")}</Text>
        <Pressable style={styles.clearButton} onPress={clear} accessibilityLabel={t("signaturepad.clearLabel")}>
          <Text style={styles.clearButtonText}>{t("signaturepad.clear")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function createStyles(isArabic: boolean) {
  return StyleSheet.create({
  block: { gap: spacing.xs },
  pad: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderStyle: "dashed",
    borderRadius: radius.md,
    backgroundColor: "#FFFFFF",
    overflow: "hidden",
    justifyContent: "center",
  },
  placeholder: {
    position: "absolute",
    alignSelf: "center",
    color: colors.onSurfaceVariant,
    fontSize: 13,
    opacity: 0.6,
  },
  toolbar: {
    flexDirection: isArabic ? "row-reverse" : "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  hint: { flex: 1, fontSize: 12, color: colors.onSurfaceVariant, textAlign: isArabic ? "right" : "left" },
  clearButton: {
    minHeight: 44,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.error,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  clearButtonText: { color: colors.error, fontWeight: "600", fontSize: 12 },
  });
}