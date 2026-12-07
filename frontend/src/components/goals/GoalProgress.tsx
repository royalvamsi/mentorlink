import React from 'react'

interface GoalProgressProps {
  value: number
}

export const GoalProgress: React.FC<GoalProgressProps> = ({ value }) => {
  return (
    <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
      <div
        className="h-2 rounded-full bg-indigo-600 transition-all duration-300"
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  )
}
