import React, { useEffect, useRef } from 'react';
import * as echarts from 'echarts';

interface EChartBoxProps {
  option: echarts.EChartsOption;
  className?: string;
  height?: number | string;
  onChartClick?: (params: any) => void;
}

export const EChartBox: React.FC<EChartBoxProps> = ({
  option,
  className = '',
  height = 280,
  onChartClick,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const clickRef = useRef(onChartClick);
  clickRef.current = onChartClick;

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    chartRef.current = chart;

    const handleClick = (params: any) => {
      clickRef.current?.(params);
    };
    chart.on('click', handleClick);

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(ref.current);

    return () => {
      chart.off('click', handleClick);
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (chartRef.current) {
      chartRef.current.setOption(option, true);
    }
  }, [option]);

  return (
    <div
      ref={ref}
      className={`${onChartClick ? 'cursor-pointer' : ''} ${className}`}
      style={{ width: '100%', height }}
    />
  );
};
