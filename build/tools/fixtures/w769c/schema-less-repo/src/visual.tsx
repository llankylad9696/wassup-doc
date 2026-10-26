import React from "react";

export const SchemaLessVisual: React.FC<{title: string; count: number; accent: string}> = ({title, count, accent}) => (
  <div style={{color: accent}}>{title}: {count}</div>
);
