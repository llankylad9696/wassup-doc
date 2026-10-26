import React from "react";
import {AbsoluteFill, useCurrentFrame} from "remotion";

export const DeterministicVisual: React.FC<{label: string; frames: number}> = ({label}) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{backgroundColor: "#18314b", color: "#ffffff", alignItems: "center", justifyContent: "center"}}>
      <span>{label} {frame}</span>
    </AbsoluteFill>
  );
};
