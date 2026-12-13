import React, { useMemo } from "react";
import { View, StyleSheet } from "react-native";
import Svg, { Path } from "react-native-svg";
import { colors, radius } from "../theme/tokens";

function parsePathBounds(d: string) {
  const nums = d.match(/-?\d+(?:\.\d+)?/g)?.map((n) => parseFloat(n)) ?? [];
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    xs.push(nums[i]);
    ys.push(nums[i + 1]);
  }
  if (xs.length === 0) return null;
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const pad = Math.max(4, (maxY - minY) * 0.1);
  return { minX: minX - pad, minY: minY - pad, w: Math.max(1, maxX - minX) + pad * 2, h: Math.max(1, maxY - minY) + pad * 2 };
}

/**
 * عارض توقيع محفوظ: يستقبل مسار SVG (M…L…) الناتج من SignaturePad ويكبّره
 * داخل إطار ثابت حتى يظهر بوضوح دون علمٍ بإحداثيات اللوحة وقت الرسم.
 */
export function SignaturePreview({
  signature,
  height = 72,
}: {
  signature: string | null | undefined;
  height?: number;
}) {
  const bounds = useMemo(() => (signature ? parsePathBounds(signature) : null), [signature]);
  if (!signature || !bounds) return null;
  return (
    <View style={[styles.box, { height }]}>
      <Svg
        width="100%"
        height={height - 8}
        viewBox={`${bounds.minX} ${bounds.minY} ${bounds.w} ${bounds.h}`}
        preserveAspectRatio="xMidYMid meet"
      >
        <Path
          d={signature}
          stroke="#0B2239"
          strokeWidth={Math.max(1.5, bounds.h / 40)}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    backgroundColor: "#FFFFFF",
    justifyContent: "center",
    paddingHorizontal: 8,
  },
});
