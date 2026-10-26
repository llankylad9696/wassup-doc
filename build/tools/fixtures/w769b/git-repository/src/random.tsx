import React from "react";
import {AbsoluteFill} from "remotion";

export const RandomVisual: React.FC = () => {
  const hue = Math.floor(Math.random() * 360);
  return <AbsoluteFill style={{backgroundColor: `hsl(${hue}, 80%, 50%)`}}>Random fixture</AbsoluteFill>;
};
