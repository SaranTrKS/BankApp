import { AfterViewInit, Component, ElementRef, Input, OnChanges, OnDestroy, SimpleChanges, ViewChild } from '@angular/core';
import { Chart, registerables } from 'chart.js';
import { formatInr, formatTenure } from '../calculators';
import { GrowthPoint } from '../models';

Chart.register(...registerables);

@Component({
  selector: 'app-chart-line',
  standalone: true,
  template: `<canvas #canvas></canvas>`,
  styles: [
    `
      :host {
        display: block;
        height: 180px;
      }
      canvas {
        width: 100% !important;
        height: 100% !important;
      }
    `,
  ],
})
export class ChartLine implements AfterViewInit, OnChanges, OnDestroy {
  @Input() points: GrowthPoint[] = [];
  @Input() color = '#1b5e20';
  /** Light text/grid for dark backgrounds (kiosk + dark website theme). */
  @Input() dark = false;
  /** Bigger axis/legend text for the kiosk's large touchscreen. */
  @Input() large = false;

  @ViewChild('canvas', { static: true }) canvasRef!: ElementRef<HTMLCanvasElement>;

  private chart?: Chart;

  ngAfterViewInit(): void {
    this.build();
  }

  /** (Re)creates the chart — also when the theme switches, since colours are fixed at creation. */
  private build(): void {
    this.chart = new Chart(this.canvasRef.nativeElement, {
      type: 'line',
      data: {
        labels: this.points.map((p) => formatTenure(p.days)),
        datasets: [
          {
            data: this.points.map((p) => p.value),
            borderColor: this.color,
            backgroundColor: this.hexToRgba(this.color, 0.15),
            fill: true,
            tension: 0.3,
            pointRadius: 0,
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 500, easing: 'easeOutQuart' },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => formatInr(ctx.parsed.y as number),
            },
          },
        },
        scales: {
          x: { ticks: { maxTicksLimit: 6, font: { size: this.large ? 15 : 10 }, color: this.dark ? '#b9d7bd' : undefined }, grid: { display: false } },
          y: {
            grid: { color: this.dark ? 'rgba(255, 255, 255, 0.08)' : undefined },
            ticks: {
              color: this.dark ? '#b9d7bd' : undefined,
              font: { size: this.large ? 15 : 10 },
              callback: (value) => formatInr(value as number),
            },
          },
        },
      },
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.chart) return;
    if (changes['dark'] || changes['color'] || changes['large']) {
      this.chart.destroy();
      this.build();
      return;
    }
    if (changes['points']) {
      this.chart.data.labels = this.points.map((p) => formatTenure(p.days));
      this.chart.data.datasets[0].data = this.points.map((p) => p.value);
      this.chart.update();
    }
  }

  ngOnDestroy(): void {
    this.chart?.destroy();
  }

  private hexToRgba(hex: string, alpha: number): string {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
}
