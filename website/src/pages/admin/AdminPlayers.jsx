import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowLeft, BarChart3, CheckCircle2, ChevronLeft, ChevronRight, Edit3, Lightbulb, Plus, Trash2 } from 'lucide-react'
import AdminLayout, {
  AdminButton,
  AdminCard,
  AdminField,
  AdminInput,
  AdminModal,
  AdminSelect,
  EmptyState,
  GraphValueHelp,
  StatusBadge,
  TableSkeletonRows,
  ValueHelp,
  formatDate,
  getName,
  initials,
  positions,
} from './AdminLayout'
import { apiRequest, deleteResource, listResource, readSavedUser, registerUser, updateResource } from '../../lib/api'
import { toLocalDateKey } from '../../lib/dateKeys'

const blankCreate = {
  name: '',
  email: '',
  password: '',
  position: 'OH',
  jersey_number: '',
  team_id: '',
}
const PLAYERS_PER_PAGE = 4

const getLogMetric = (log) => String(log.notes || '').match(/metric:\s*([a-z_]+)/i)?.[1] || ''
const getLogDate = (log) => (
  String(log.notes || '').match(/session_date:\s*([0-9-]+)/i)?.[1]
  || String(log.created_at || '').slice(0, 10)
)
const toNumber = (value) => {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

const extractMeasurementEntries = (logs = []) => (
  logs
    .map((log) => {
      if (!/^(Performance record|Trainer attendance input|Sample data \(synthetic; not measured\))\n/i.test(String(log.notes || ''))) return null
      const metric = getLogMetric(log)
      const value = log.value == null ? null : toNumber(log.value)
      if (value === null || !metric) return null

      const type = metric === 'highest_jump'
        ? 'jump'
        : metric === 'strongest_spike'
          ? 'spike'
          : metric === 'speed'
            ? 'speed'
          : metric === 'avg_heart_rate'
            ? 'heart'
            : ''

      if (!type) return null

      return {
        id: log.id,
        date: getLogDate(log),
        metric,
        type,
        value,
        sample: String(log.notes || '').includes('Sample data (synthetic'),
      }
    })
    .filter(Boolean)
    .sort((first, second) => first.date.localeCompare(second.date) || Number(first.id || 0) - Number(second.id || 0))
)

const average = (values = []) => {
  const validValues = values.filter((value) => Number.isFinite(value))
  if (!validValues.length) return null
  return validValues.reduce((sum, value) => sum + value, 0) / validValues.length
}

const seriesFor = (entries, metric) => entries.filter((entry) => entry.metric === metric)
const valuesFor = (entries, metric) => seriesFor(entries, metric).map((entry) => entry.value)
const latestValue = (values = []) => values.length ? values[values.length - 1] : null
const previousValue = (values = []) => values.length >= 2 ? values[values.length - 2] : null
const percentChange = (previous, latest) => previous ? ((latest - previous) / previous) * 100 : 0
const recentRange = (values = [], count = 3) => {
  const recent = values.slice(-count)
  if (recent.length < count) return null
  return Math.max(...recent) - Math.min(...recent)
}

const addTrendRecommendation = ({
  values,
  label,
  unit = '',
  goodThreshold = 4,
  badThreshold = -5,
  improveText,
  declineText,
  steadyText,
  suggestion,
  needsImprovement,
  keepItUp,
}) => {
  const previous = previousValue(values)
  const latest = latestValue(values)
  if (previous === null || latest === null) return

  const change = percentChange(previous, latest)
  const suffix = unit ? ` ${unit}` : ''

  if (change <= badThreshold) {
    needsImprovement.push({
      title: `${label} dropped ${Math.abs(change).toFixed(0)}% (${previous.toFixed(1)}${suffix} to ${latest.toFixed(1)}${suffix})`,
      suggestion: declineText || suggestion,
    })
  } else if (change >= goodThreshold) {
    keepItUp.push(improveText || `${label} improved ${change.toFixed(0)}% over the last entry.`)
  } else if (steadyText) {
    keepItUp.push(steadyText)
  }
}

const buildPlayerAnalysis = (logs = []) => {
  const entries = extractMeasurementEntries(logs)
  if (entries.length < 5) return { ready: false, entries }

  const jumpValues = valuesFor(entries, 'highest_jump')
  const totalJumpValues = valuesFor(entries, 'total_jumps')
  const spikeValues = valuesFor(entries, 'strongest_spike')
  const totalSpikeValues = valuesFor(entries, 'total_spikes')
  const heartValues = valuesFor(entries, 'avg_heart_rate')
  const needsImprovement = []
  const keepItUp = []

  addTrendRecommendation({
    values: jumpValues,
    label: 'Jump height',
    unit: 'in',
    declineText: 'Add plyometrics 2x/week, reduce heavy jump volume for one session, and review approach mechanics.',
    steadyText: 'Jump height is holding steady across recent sessions.',
    needsImprovement,
    keepItUp,
  })

  const jumpRange = recentRange(jumpValues, 3)
  if (jumpRange !== null && jumpRange >= 5) {
    needsImprovement.push({
      title: `Jump consistency varies by ${jumpRange.toFixed(1)} inches recently`,
      suggestion: 'Use a fixed approach rhythm and film takeoff timing before adding more volume.',
    })
  } else if (jumpRange !== null) {
    keepItUp.push('Jump consistency is controlled across the last three jump readings.')
  }

  if (spikeValues.length >= 3) {
    const recent = spikeValues.slice(-3)
    const range = Math.max(...recent) - Math.min(...recent)

    if (range <= 3) {
      needsImprovement.push({
        title: `Spike speed plateaued (${Math.min(...recent).toFixed(0)}-${Math.max(...recent).toFixed(0)} km/h recently)`,
        suggestion: 'Add wrist strength and approach-speed work next block.',
      })
    } else if (recent[recent.length - 1] >= Math.max(...recent.slice(0, -1))) {
      keepItUp.push('Spike speed is trending upward in recent sessions.')
    }
  }

  addTrendRecommendation({
    values: spikeValues,
    label: 'Strongest spike',
    unit: 'km/h',
    goodThreshold: 3,
    badThreshold: -4,
    declineText: 'Check shoulder fatigue and add medicine-ball throws before max-speed attacks.',
    needsImprovement,
    keepItUp,
  })

  const latestTotalJumps = latestValue(totalJumpValues)
  const latestTotalSpikes = latestValue(totalSpikeValues)
  if (latestTotalJumps !== null) {
    if (latestTotalJumps >= 70) {
      needsImprovement.push({
        title: `Jump load is high at ${latestTotalJumps.toFixed(0)} jumps`,
        suggestion: 'Reduce extra jump drills next session and prioritize landing quality.',
      })
    } else if (latestTotalJumps >= 35) {
      keepItUp.push('Jump volume is in a productive training range.')
    } else {
      needsImprovement.push({
        title: `Jump volume is low at ${latestTotalJumps.toFixed(0)} jumps`,
        suggestion: 'Add controlled approach-jump sets if the player is not on a recovery day.',
      })
    }
  }

  if (latestTotalSpikes !== null) {
    if (latestTotalSpikes >= 45) {
      needsImprovement.push({
        title: `Spike volume is high at ${latestTotalSpikes.toFixed(0)} spikes`,
        suggestion: 'Limit max-effort swings and add shoulder recovery work after practice.',
      })
    } else if (latestTotalSpikes >= 15) {
      keepItUp.push('Spike volume is enough to evaluate attack rhythm without overloading the shoulder.')
    } else {
      needsImprovement.push({
        title: `Spike volume is low at ${latestTotalSpikes.toFixed(0)} spikes`,
        suggestion: 'Add target-based attack reps when shoulder status is clear.',
      })
    }
  }

  if (latestTotalJumps !== null && latestTotalSpikes !== null && latestTotalJumps > 0) {
    const spikeRate = (latestTotalSpikes / latestTotalJumps) * 100
    if (spikeRate < 25) {
      needsImprovement.push({
        title: `Attack conversion is low at ${spikeRate.toFixed(0)} spikes per 100 jumps`,
        suggestion: 'Pair approach jumps with controlled arm-swing timing instead of isolated jumping.',
      })
    } else if (spikeRate <= 75) {
      keepItUp.push('Jump-to-spike balance looks useful for volleyball-specific power.')
    } else {
      needsImprovement.push({
        title: `Spike-to-jump ratio is heavy at ${spikeRate.toFixed(0)} spikes per 100 jumps`,
        suggestion: 'Add non-swing jump mechanics to protect shoulder load while keeping leg power work.',
      })
    }
  }

  if (heartValues.length >= 2) {
    const early = average(heartValues.slice(0, Math.ceil(heartValues.length / 2)))
    const recent = average(heartValues.slice(-Math.ceil(heartValues.length / 2)))
    if (early !== null && recent !== null) {
      const change = early ? ((recent - early) / early) * 100 : 0
      if (change <= -5) {
        keepItUp.push(`Average heart-rate load improved ${Math.abs(change).toFixed(0)}%.`)
      } else if (change >= 8) {
        needsImprovement.push({
          title: `Average heart-rate load rose ${change.toFixed(0)}%`,
          suggestion: 'Add recovery intervals and monitor fatigue before high-volume drills.',
        })
      }
    }
  }

  const latestHeart = latestValue(heartValues)
  if (latestHeart !== null) {
    if (latestHeart >= 175) {
      needsImprovement.push({
        title: `Heart-rate load is very high at ${latestHeart.toFixed(0)} bpm`,
        suggestion: 'Use longer rest blocks and avoid stacking max jump and max spike sets.',
      })
    } else if (latestHeart >= 150 && latestHeart <= 165) {
      keepItUp.push('Heart rate is in a strong volleyball conditioning zone for power work.')
    } else if (latestHeart < 120) {
      needsImprovement.push({
        title: `Heart-rate load is low at ${latestHeart.toFixed(0)} bpm`,
        suggestion: 'Increase drill tempo if the goal is conditioning, or mark the day as recovery.',
      })
    }
  }

  if (!needsImprovement.length) {
    needsImprovement.push({
      title: 'No major regression detected in the latest measurements',
      suggestion: 'Keep collecting jump, spike, and heart-rate data each session.',
    })
  }

  if (!keepItUp.length) {
    keepItUp.push('Consistent data logging is improving the quality of player decisions.')
  }

  const tip = latestHeart
    ? `Target controlled spikes while heart rate is near ${Math.max(120, latestHeart - 5).toFixed(0)}-${(latestHeart + 5).toFixed(0)} bpm, then compare jump height after the set.`
    : 'Capture heart rate with jump and spike values next session to unlock better workload guidance.'

  return { ready: true, entries, needsImprovement, keepItUp, tip }
}

const MeasurementTrendChart = ({ entries = [] }) => {
  const width = 560
  const height = 180
  const padding = 28
  const chartEntries = entries.slice(-30)
  const series = ['jump', 'spike', 'speed', 'heart'].map((type) => {
    const values = chartEntries.filter((entry) => entry.type === type).slice(-8)
    const rawValues = values.map((entry) => entry.value)
    const minValue = Math.min(...rawValues)
    const maxValue = Math.max(...rawValues)

    return {
      type,
      values,
      minValue: Number.isFinite(minValue) ? minValue : 0,
      maxValue: Number.isFinite(maxValue) ? maxValue : 1,
    }
  }).filter((item) => item.values.length)
  const dates = series.flatMap((item) => item.values.map((entry) => Date.parse(`${entry.date}T00:00:00Z`))).filter(Number.isFinite)
  const minDate = Math.min(...dates)
  const maxDate = Math.max(...dates)
  const xFor = (entry) => minDate === maxDate || !Number.isFinite(Date.parse(`${entry.date}T00:00:00Z`))
    ? width / 2
    : padding + ((Date.parse(`${entry.date}T00:00:00Z`) - minDate) / (maxDate - minDate)) * (width - padding * 2)
  const yFor = (value, minValue, maxValue) => {
    if (maxValue === minValue) return height / 2
    return height - padding - ((value - minValue) / Math.max(maxValue - minValue, 1)) * (height - padding * 2)
  }
  const pointsFor = (item) => item.values.map((entry) => (
    `${xFor(entry)},${yFor(entry.value, item.minValue, item.maxValue)}`
  )).join(' ')

  if (!series.length) {
    return (
      <div className="admin-analysis-chart admin-analysis-chart-empty">
        <span>No measurement trend yet.</span>
      </div>
    )
  }

  return (
    <svg className="admin-analysis-chart" viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Player line measurement trend chart">
      <line className="admin-analysis-chart-grid" x1={padding} x2={width - padding} y1={height - padding} y2={height - padding} />
      <line className="admin-analysis-chart-grid" x1={padding} x2={width - padding} y1={padding} y2={padding} />
      <line className="admin-analysis-chart-grid muted" x1={padding} x2={width - padding} y1={height / 2} y2={height / 2} />
      {series.map((item) => (
        <g className={`admin-analysis-series ${item.type}`} key={item.type}>
          {item.values.length > 1 ? <polyline points={pointsFor(item)} /> : null}
          {item.values.map((entry, index) => (
            <GraphValueHelp
              key={`${item.type}-${entry.id || entry.date}-${index}`}
              label={`${item.type}: ${entry.value} ${item.type === 'jump' ? 'in' : item.type === 'heart' ? 'bpm' : 'km/h'}`}
              description={`Recorded measurement on ${entry.date}. This point is a single input, not an average. Vertical position uses this metric's minimum (${item.minValue}) and a range of max(${item.maxValue} − ${item.minValue}, 1); equal values are centered. Dates determine horizontal position.${entry.sample ? ' This is synthetic sample data.' : ''}`}>
              <circle className="admin-graph-hit" cx={xFor(entry)} cy={yFor(entry.value, item.minValue, item.maxValue)} r="12" /><circle cx={xFor(entry)} cy={yFor(entry.value, item.minValue, item.maxValue)} r="4" />
            </GraphValueHelp>
          ))}
        </g>
      ))}
    </svg>
  )
}

const PlayerPerformanceAnalysis = ({ player, logs = [] }) => {
  const analysis = buildPlayerAnalysis(logs)

  if (!analysis.ready) {
    return (
      <div className="admin-player-analysis admin-player-analysis-pending">
        <div>
          <span className="admin-kicker">Performance Analysis</span>
          <h4>Collecting baseline</h4>
          <p>{analysis.entries.length ? `${Math.max(0, 5 - analysis.entries.length)} more measurements needed before suggestions appear.` : 'The trainer needs to add measurements before trends appear.'}</p>
          {analysis.entries.length > 0 && <><MeasurementTrendChart entries={analysis.entries} /><p>Each metric uses its own vertical scale. Hover over a point for its value and date; jump is measured in inches.</p></>}
        </div>
      </div>
    )
  }

  return (
    <section className="admin-player-analysis">
      <div className="admin-player-analysis-head">
        <div>
          <span className="admin-kicker">Performance Analysis</span>
          <h4><BarChart3 size={20} /> {player?.name || 'Player'}</h4>
        </div>
        <div className="admin-analysis-legend">
          <span className="jump">Jump</span>
          <span className="spike">Spike</span>
          <span className="speed">Speed</span>
          <span className="heart">Heart Rate</span>
        </div>
      </div>

      <MeasurementTrendChart entries={analysis.entries} />
      <p className="admin-muted">Each metric uses its own vertical scale. Hover over a point for its value and date; jump is measured in inches.</p>

      <div className="admin-player-analysis-grid">
        <div className="admin-analysis-list needs">
          <h5><AlertTriangle size={16} /> Needs Improvement</h5>
          {analysis.needsImprovement.map((item) => (
            <article key={item.title}>
              <strong>{item.title}</strong>
              <p>{item.suggestion}</p>
            </article>
          ))}
        </div>
        <div className="admin-analysis-list keep">
          <h5><CheckCircle2 size={16} /> Keep It Up</h5>
          {analysis.keepItUp.map((item) => <p key={item}>{item}</p>)}
        </div>
      </div>

      <div className="admin-analysis-tip">
        <Lightbulb size={18} />
        <p>{analysis.tip}</p>
      </div>
    </section>
  )
}

const PlayerStatsSkeleton = () => (
  <div className="admin-stats-modal admin-player-stats-skeleton" aria-label="Loading player stats">
    <div className="admin-player-summary admin-player-summary-skeleton">
      <div className="admin-player-summary-main">
        <span className="admin-skeleton-square admin-player-summary-avatar-skeleton" />
        <div className="admin-player-summary-copy-skeleton">
          <span className="admin-skeleton-line short" />
          <span className="admin-skeleton-line admin-player-name-skeleton" />
          <span className="admin-skeleton-line wide" />
          <div className="admin-player-summary-tags admin-player-summary-tags-skeleton">
            {Array.from({ length: 4 }).map((_, index) => (
              <span className="admin-skeleton-pill" key={`summary-tag-skeleton-${index}`} />
            ))}
          </div>
        </div>
      </div>

      <div className="admin-player-summary-metrics">
        {Array.from({ length: 3 }).map((_, index) => (
          <span className="admin-player-summary-metric-skeleton" key={`summary-metric-skeleton-${index}`}>
            <i />
            <b />
          </span>
        ))}
      </div>

      <div className="admin-player-analysis admin-player-analysis-skeleton">
        <div className="admin-player-analysis-head">
          <div className="admin-player-analysis-title-skeleton">
            <span className="admin-skeleton-line short" />
            <span className="admin-skeleton-line wide" />
          </div>
          <div className="admin-analysis-legend admin-analysis-legend-skeleton">
            {Array.from({ length: 3 }).map((_, index) => (
              <span key={`analysis-legend-skeleton-${index}`} />
            ))}
          </div>
        </div>
        <div className="admin-analysis-chart admin-analysis-chart-skeleton">
          <span className="admin-chart-line one" />
          <span className="admin-chart-line two" />
          <span className="admin-chart-line three" />
          <i className="admin-chart-point first" />
          <i className="admin-chart-point second" />
          <i className="admin-chart-point third" />
        </div>
      </div>
    </div>

    <div className="admin-stat-grid compact admin-player-stat-grid">
      {Array.from({ length: 6 }).map((_, index) => (
        <AdminCard className="admin-player-stat-card admin-player-stat-card-skeleton" key={`player-stat-card-skeleton-${index}`}>
          <span className="admin-skeleton-line" />
          <strong className="admin-skeleton-line short" />
        </AdminCard>
      ))}
    </div>

    <div className="admin-player-stats-layout">
      <section className="admin-stats-section admin-stats-panel admin-stats-panel-large admin-stats-panel-skeleton">
        <div className="admin-section-title">
          <span className="admin-skeleton-line wide" />
          <span className="admin-skeleton-pill" />
        </div>
        <div className="admin-performance-radar admin-performance-radar-skeleton">
          <div className="admin-performance-radar-copy-skeleton">
            <span className="admin-skeleton-line short" />
            <strong className="admin-skeleton-line wide" />
            <small className="admin-skeleton-line" />
          </div>
          <div className="admin-radar-target-skeleton">
            <span />
            <span />
            <span />
            <i />
          </div>
          <div className="admin-performance-radar-legend admin-performance-radar-legend-skeleton">
            {Array.from({ length: 5 }).map((_, index) => (
              <span key={`radar-legend-skeleton-${index}`} />
            ))}
          </div>
        </div>
      </section>

      <div className="admin-player-stats-side">
        {['training', 'health'].map((section) => (
          <section className="admin-stats-section admin-stats-panel admin-stats-side-skeleton" key={`stats-side-skeleton-${section}`}>
            <div className="admin-section-title">
              <span className="admin-skeleton-line wide" />
              <span className="admin-skeleton-pill" />
            </div>
            <div className="admin-info-list">
              {Array.from({ length: 3 }).map((_, index) => (
                <article className="admin-info-row admin-info-row-skeleton" key={`${section}-row-skeleton-${index}`}>
                  <div>
                    <span className="admin-skeleton-line wide" />
                    <small className="admin-skeleton-line" />
                  </div>
                  <span className="admin-skeleton-pill" />
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  </div>
)

const buildSkillRatings = (logs = []) => {
  const skills = [
    { metric: 'spike_rating', label: 'Spike' },
    { metric: 'receive_rating', label: 'Receiving' },
    { metric: 'block_rating', label: 'Blocking' },
    { metric: 'serve_rating', label: 'Serve' },
  ]
  return skills.map(({ metric, label }) => {
    const values = logs.filter((log) => /^(Performance record|Trainer attendance input|Sample data \(synthetic; not measured\))\n/i.test(String(log.notes || '')) && getLogMetric(log) === metric && log.value != null && Number(log.value) >= 1 && Number(log.value) <= 5).map((log) => Number(log.value))
    return { label, total: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null, count: values.length }
  })
}

const PerformanceRadar = ({ logs = [] }) => {
  const data = buildSkillRatings(logs)
  const complete = data.every((item) => item.total !== null)
  const size = 280
  const center = size / 2
  const radius = 96
  const maxTotal = 5
  const rings = [0.25, 0.5, 0.75, 1]
  const angleFor = (index) => (-90 + (360 / Math.max(data.length, 1)) * index) * (Math.PI / 180)
  const pointFor = (index, scale = 1) => {
    const angle = angleFor(index)
    const distance = radius * scale
    return {
      x: center + Math.cos(angle) * distance,
      y: center + Math.sin(angle) * distance,
    }
  }
  const polygon = complete ? data.map((item, index) => {
    const point = pointFor(index, item.total / maxTotal)
    return `${point.x},${point.y}`
  }).join(' ') : ''

  return (
    <div className="admin-performance-radar">
      <div>
        <span className="admin-kicker">Skill radar</span>
        <strong>Average skill ratings</strong>
        <small>{complete ? 'Average trainer rating on a five-star scale' : 'Add ratings for all four skills to display the radar.'}</small>
        {logs.some((log) => String(log.notes || '').includes('Sample data (synthetic')) && <small>Includes synthetic sample data.</small>}
      </div>
      {complete && <svg viewBox={`0 0 ${size} ${size}`} role="group" aria-label="Average skill ratings out of five stars">
        {data.length > 2 && rings.map((ring) => (
          <polygon
            className="admin-performance-radar-ring"
            key={ring}
            points={data.map((_, index) => {
              const point = pointFor(index, ring)
              return `${point.x},${point.y}`
            }).join(' ')}
          />
        ))}
        {data.map((item, index) => {
          const axisEnd = pointFor(index, 1)
          const labelPoint = pointFor(index, 1.22)

          return (
            <g key={item.label}>
              <line className="admin-performance-radar-axis" x1={center} y1={center} x2={axisEnd.x} y2={axisEnd.y} />
              <text x={labelPoint.x} y={labelPoint.y} textAnchor="middle">{item.label}</text>
            </g>
          )
        })}
        {polygon && <polygon className="admin-performance-radar-area" points={polygon} />}
        {data.map((item, index) => {
          const point = pointFor(index, item.total / maxTotal)
          return (
            <GraphValueHelp key={`${item.label}-point`} label={`${item.label}: ${item.total.toFixed(2)} / 5`} description={`Sum of ${item.count} trainer-entered ${item.label.toLowerCase()} ratings ÷ ${item.count} = ${item.total.toFixed(2)}. The radar uses a fixed maximum of five stars.`}>
              <circle className="admin-graph-hit" cx={point.x} cy={point.y} r="12" /><circle cx={point.x} cy={point.y} r="5" />
            </GraphValueHelp>
          )
        })}
      </svg>}
      <div className="admin-performance-radar-legend">
        {data.map((item) => (
          <span key={item.label}>
            <b>{item.total === null ? 'Not rated' : `${item.total.toFixed(1)} / 5`}</b>
            {item.label}{item.count ? ` (${item.count})` : ''}
            <ValueHelp label={`${item.label} average`}>{item.count ? `Sum of ${item.count} trainer-entered ratings ÷ ${item.count} = ${item.total.toFixed(2)} out of 5. The display is rounded to one decimal. The radar uses a fixed maximum of 5.` : 'No trainer-entered ratings are available for this skill. Unrated skills are not treated as zero.'}</ValueHelp>
          </span>
        ))}
      </div>
    </div>
  )
}

const AdminPlayers = ({ currentPath = '#coach/players' }) => {
  const currentUser = readSavedUser()
  const isTrainerView = currentUser?.role === 'trainer'
  const pathParts = currentPath.replace(/^#/, '').split('/')
  const currentBase = pathParts[0] || (isTrainerView ? 'trainer' : 'coach')
  const isStatsPage = pathParts[1] === 'player-stats'
  const statsPlayerId = pathParts[2]
  const pageTitle = isStatsPage ? 'Player Stats' : isTrainerView ? 'My Players' : 'Players'
  const [players, setPlayers] = useState([])
  const [teams, setTeams] = useState([])
  const [memberships, setMemberships] = useState([])
  const [createModal, setCreateModal] = useState(false)
  const [editModal, setEditModal] = useState(false)
  const [createForm, setCreateForm] = useState(blankCreate)
  const [editForm, setEditForm] = useState(null)
  const [stats, setStats] = useState(null)
  const [error, setError] = useState('')
  const [playersPage, setPlayersPage] = useState(1)
  const [loading, setLoading] = useState(true)

  const teamByPlayer = useMemo(() => {
    const map = new Map()
    memberships.forEach((membership) => map.set(String(membership.player_id), membership.team_id))
    return map
  }, [memberships])
  const totalPlayersPages = Math.max(1, Math.ceil(players.length / PLAYERS_PER_PAGE))
  const visiblePlayers = useMemo(() => {
    const start = (playersPage - 1) * PLAYERS_PER_PAGE
    return players.slice(start, start + PLAYERS_PER_PAGE)
  }, [players, playersPage])

  const load = useCallback(async () => {
    setLoading(true)
    const teamParams = {
      limit: 100,
      ...(currentUser?.role === 'coach' && currentUser?.id ? { coach_id: currentUser.id } : {}),
    }
    const [playerRows, teamRows, memberRows, trainerLinkRows] = await Promise.all([
      listResource('players'),
      listResource('teams', teamParams),
      listResource('team-members', { limit: 100 }),
      isTrainerView ? listResource('team-trainers', { limit: 100 }) : Promise.resolve([]),
    ])

    if (isTrainerView) {
      const trainerTeamIds = new Set(
        trainerLinkRows
          .filter((link) => String(link.trainer_id) === String(currentUser?.id))
          .map((link) => String(link.team_id)),
      )
      const scopedMemberships = memberRows.filter((membership) => trainerTeamIds.has(String(membership.team_id)))
      const scopedPlayerIds = new Set(scopedMemberships.map((membership) => String(membership.player_id)))

      setPlayers(playerRows.filter((player) => scopedPlayerIds.has(String(player.id))))
      setTeams(teamRows.filter((team) => trainerTeamIds.has(String(team.id))))
      setMemberships(scopedMemberships)
      setLoading(false)
      return
    }

    const coachTeamIds = new Set(teamRows.map((team) => String(team.id)))
    const scopedMemberships = memberRows.filter((membership) => coachTeamIds.has(String(membership.team_id)))
    const scopedPlayerIds = new Set(scopedMemberships.map((membership) => String(membership.player_id)))

    setPlayers(playerRows.filter((player) => scopedPlayerIds.has(String(player.id))))
    setTeams(teamRows)
    setMemberships(scopedMemberships)
    setLoading(false)
  }, [currentUser?.id, currentUser?.role, isTrainerView])

  const createPlayer = async (event) => {
    event.preventDefault()

    try {
      const player = await registerUser({
        name: createForm.name,
        email: createForm.email,
        password: createForm.password,
        role: 'player',
        position: createForm.position,
        jersey_number: createForm.jersey_number ? Number(createForm.jersey_number) : null,
      })

      if (createForm.team_id) {
        await apiRequest(`/teams/${createForm.team_id}/members`, {
          method: 'POST',
          body: { player_id: player.id, joined_at: toLocalDateKey() },
        })
      }

      setCreateModal(false)
      setCreateForm(blankCreate)
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  const openEdit = (player) => {
    setEditForm({
      id: player.id,
      name: player.name || '',
      email: player.email || '',
      position: player.position || 'OH',
      jersey_number: player.jersey_number || '',
      is_active: player.is_active ?? true,
    })
    setEditModal(true)
  }

  const savePlayer = async (event) => {
    event.preventDefault()

    try {
      await updateResource('users', editForm.id, {
        name: editForm.name,
        email: editForm.email,
        position: editForm.position,
        jersey_number: editForm.jersey_number ? Number(editForm.jersey_number) : null,
        is_active: Boolean(editForm.is_active),
      })
      setEditModal(false)
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  const removePlayer = async (player) => {
    if (!window.confirm(`Delete ${player.name}?`)) return

    try {
      await deleteResource('users', player.id)
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  const loadPlayerStats = useCallback(async (playerOrId) => {
    const playerId = typeof playerOrId === 'object' ? playerOrId.id : playerOrId
    const selectedPlayer = typeof playerOrId === 'object' ? playerOrId : null
    setStats({ loading: true, player: selectedPlayer })

    const [summary, logs, assignments, attendance, injuries] = await Promise.all([
      apiRequest(`/players/${playerId}/summary`),
      apiRequest(`/players/${playerId}/performance-logs`),
      apiRequest(`/players/${playerId}/training-assignments`),
      apiRequest(`/players/${playerId}/attendance`),
      apiRequest(`/players/${playerId}/injuries`),
    ])
    setStats({ ...summary, player: summary.player || selectedPlayer, logs, assignments, attendance, injuries, loading: false })
  }, [])

  const openStats = (player) => {
    window.location.hash = `${currentBase}/player-stats/${player.id}`
  }

  useEffect(() => {
    load().catch((err) => {
      setError(err.message)
      setLoading(false)
    })

    if (isStatsPage && statsPlayerId) {
      loadPlayerStats(statsPlayerId).catch((err) => setError(err.message))
    }
  }, [isStatsPage, load, loadPlayerStats, statsPlayerId])

  useEffect(() => {
    setPlayersPage((current) => Math.min(Math.max(current, 1), totalPlayersPages))
  }, [totalPlayersPages])

  const renderStatsContent = () => (
    <>
      {stats?.loading && <PlayerStatsSkeleton />}
      {stats?.error && <div className="admin-alert">{stats.error}</div>}
      {stats && !stats.loading && !stats.error && (
        <div className="admin-stats-modal">
          <div className="admin-player-summary">
            <div className="admin-player-summary-main">
              <span className="admin-player-summary-avatar">{initials(stats.player?.name || stats.player?.email)}</span>
              <div className="admin-player-summary-copy">
                <span className="admin-kicker">Player profile</span>
                <h3>{stats.player?.name || 'Player'}</h3>
                <p>{stats.player?.email || 'No email saved'}</p>
                <div className="admin-player-summary-tags">
                  <StatusBadge tone={stats.player?.is_active ? 'success' : 'warning'}>
                    {stats.player?.is_active ? 'Active' : 'Inactive'}
                  </StatusBadge>
                  <span>{getName(teams, teamByPlayer.get(String(stats.player?.id)))}</span>
                  <span>{stats.player?.position || 'No position'}</span>
                  <span>#{stats.player?.jersey_number || '-'}</span>
                </div>
              </div>
            </div>
            <div className="admin-player-summary-metrics" aria-label="Player stat overview">
              <span>
                <strong>{stats.logs?.length || 0}</strong>
                <small>Logs <ValueHelp label="Player performance logs">Number of performance log records returned for this player, including measurements and other log types.</ValueHelp></small>
              </span>
              <span>
                <strong>{stats.training?.completed || 0}/{stats.training?.total_assignments || 0}</strong>
                <small>Training <ValueHelp label="Training completion">Completed assignments / total assignments from the player's scoped trainer-owned training assignments.</ValueHelp></small>
              </span>
              <span>
                <strong>{Number(stats.wellness?.avg_rpe || 0).toFixed(1)}</strong>
                <small>Avg RPE <ValueHelp label="Average RPE">Database average of non-null RPE values in this player's performance logs, rounded to one decimal. The current display uses 0 when no average is available.</ValueHelp></small>
              </span>
            </div>
            <PlayerPerformanceAnalysis player={stats.player} logs={stats.logs || []} />
          </div>

          <div className="admin-stat-grid compact admin-player-stat-grid">
            <AdminCard className="admin-player-stat-card">
              <span className="admin-muted">Assignments <ValueHelp label="Training assignments">Count of scoped assignments from trainers assigned to this player's teams and drills owned by those trainers.</ValueHelp></span>
              <strong>{stats.training?.total_assignments || 0}</strong>
            </AdminCard>
            <AdminCard className="admin-player-stat-card">
              <span className="admin-muted">Completed <ValueHelp label="Completed assignments">Number of the player's scoped assignments whose status is completed.</ValueHelp></span>
              <strong>{stats.training?.completed || 0}</strong>
            </AdminCard>
            <AdminCard className="admin-player-stat-card">
              <span className="admin-muted">Avg RPE <ValueHelp label="Average RPE">Average of non-null RPE values from the player's performance logs, rounded to one decimal; missing averages are shown as 0.</ValueHelp></span>
              <strong>{Number(stats.wellness?.avg_rpe || 0).toFixed(1)}</strong>
            </AdminCard>
            <AdminCard className="admin-player-stat-card">
              <span className="admin-muted">Attendance <ValueHelp label="Attendance logs">Count of attendance records returned for this player; it is not an attendance percentage.</ValueHelp></span>
              <strong>{stats.attendance?.length || 0}</strong>
            </AdminCard>
            <AdminCard className="admin-player-stat-card">
              <span className="admin-muted">Drill Success <ValueHelp label="Drill success">Database average of per-drill success count ÷ (success count + failure count) × 100, excluding drills with no attempts, rounded to a whole percent. The current display uses 0 when no average is available.</ValueHelp></span>
              <strong>{Number(stats.drills?.avg_success_rate || 0).toFixed(0)}%</strong>
            </AdminCard>
            <AdminCard className="admin-player-stat-card">
              <span className="admin-muted">Active Injuries <ValueHelp label="Active injuries">Count of returned injury records without a recovery date.</ValueHelp></span>
              <strong>{stats.active_injuries?.length || 0}</strong>
            </AdminCard>
          </div>

          <div className="admin-player-stats-layout">
            <section className="admin-stats-section admin-stats-panel admin-stats-panel-large">
              <div className="admin-section-title">
                <h3>Performance Logs</h3>
                <span>{stats.logs?.length || 0} total</span>
              </div>
              <PerformanceRadar logs={stats.logs || []} />
            </section>

            <div className="admin-player-stats-side">
              <section className="admin-stats-section admin-stats-panel">
                <div className="admin-section-title">
                  <h3>Training Assignments</h3>
                  <span>{stats.assignments?.length || 0} records</span>
                </div>
                <div className="admin-info-list">
                  {(stats.assignments || []).slice(0, 4).map((assignment) => (
                    <article className="admin-info-row" key={assignment.id}>
                      <div>
                        <strong>{assignment.drill_name || assignment.focus_area || 'Training assignment'}</strong>
                        <small>{assignment.focus_area || assignment.drill_description || 'No description'}</small>
                      </div>
                      <StatusBadge tone={assignment.status === 'completed' ? 'success' : assignment.status === 'overdue' ? 'warning' : 'secondary'}>
                        {assignment.status || 'pending'}
                      </StatusBadge>
                    </article>
                  ))}
                  {!stats.assignments?.length && <EmptyState>No training assignments yet.</EmptyState>}
                </div>
              </section>

              <section className="admin-stats-section admin-stats-panel">
                <div className="admin-section-title">
                  <h3>Health and Attendance</h3>
                  <span>Latest records</span>
                </div>
                <div className="admin-info-list">
                  {(stats.attendance || []).slice(0, 2).map((item) => (
                    <article className="admin-info-row" key={`attendance-${item.id}`}>
                      <div>
                        <strong>{item.status || 'Attendance'}</strong>
                        <small>{item.session_type || 'session'} - {formatDate(item.session_date)}</small>
                      </div>
                      <span className="admin-muted">{item.reason || 'Logged'}</span>
                    </article>
                  ))}
                  {(stats.injuries || []).slice(0, 2).map((injury) => (
                    <article className="admin-info-row" key={`injury-${injury.id}`}>
                      <div>
                        <strong>{injury.injury_type || 'Injury log'}</strong>
                        <small>{injury.body_part || 'No body part'} - {formatDate(injury.occurred_at)}</small>
                      </div>
                      <StatusBadge tone={injury.recovered_at ? 'success' : 'warning'}>
                        {injury.recovered_at ? 'Recovered' : 'Active'}
                      </StatusBadge>
                    </article>
                  ))}
                  {!stats.attendance?.length && !stats.injuries?.length && <EmptyState>No health or attendance logs yet.</EmptyState>}
                </div>
              </section>
            </div>
          </div>

          <p className="admin-muted admin-player-last-logged">Last logged: {formatDate(stats.wellness?.last_logged_at)}</p>
        </div>
      )}
    </>
  )

  if (isStatsPage) {
    return (
      <AdminLayout title={pageTitle} currentPath={currentPath}>
        {error && <div className="admin-alert">{error}</div>}
        <AdminCard className="admin-player-stats-page">
          <div className="admin-card-header admin-player-stats-page-header">
            <div className="admin-player-stats-title">
              <button
                type="button"
                className="admin-team-back"
                onClick={() => { window.location.hash = `${currentBase}/players` }}
                aria-label="Back to My Players"
              >
                <ArrowLeft size={18} />
              </button>
              <div>
                <h2>Player Stats</h2>
                <p className="admin-muted">
                  Review {stats?.player?.name ? `${stats.player.name}'s` : "the player's"} database-backed performance, training, attendance, and health records.
                </p>
              </div>
            </div>
          </div>
          {renderStatsContent()}
        </AdminCard>
      </AdminLayout>
    )
  }

  return (
    <AdminLayout title={pageTitle} currentPath={currentPath}>
      {error && <div className="admin-alert">{error}</div>}

      <AdminCard>
        <div className="admin-card-header">
          <div>
            <h2>All Players</h2>
            <p className="admin-muted">
              {isTrainerView ? 'Review players assigned to your teams.' : 'Create, edit, delete, and inspect player stats.'}
            </p>
          </div>
          {!isTrainerView && (
            <AdminButton onClick={() => setCreateModal(true)}>
              <Plus size={17} />
              Create Player
            </AdminButton>
          )}
        </div>

        <div className="admin-table">
          <table className="admin-native-table">
            <thead>
              <tr>
                <th>Player <ValueHelp label="Player">Name and contact details from the player's account.</ValueHelp></th>
                <th>Team <ValueHelp label="Team">The player's linked team in the current roster.</ValueHelp></th>
                <th>Position <ValueHelp label="Position">The position saved on the player's profile.</ValueHelp></th>
                <th>Jersey <ValueHelp label="Jersey number">The jersey number saved on the player's profile.</ValueHelp></th>
                <th>Status <ValueHelp label="Account status">Whether the player account is active or inactive.</ValueHelp></th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <TableSkeletonRows rows={4} columns={6} />
              ) : visiblePlayers.map((player) => (
                <tr key={player.id}>
                  <td>
                    <span className="admin-player">
                      <b>{initials(player.name)}</b>
                      <span>
                        <strong>{player.name}</strong>
                        <small>{player.email}</small>
                      </span>
                    </span>
                  </td>
                  <td>{getName(teams, teamByPlayer.get(String(player.id)))}</td>
                  <td>{player.position || '-'}</td>
                  <td>{player.jersey_number || '-'}</td>
                  <td>
                    <StatusBadge tone={player.is_active ? 'success' : 'warning'}>
                      {player.is_active ? 'Active' : 'Inactive'}
                    </StatusBadge>
                  </td>
                  <td>
                    <div className="admin-actions">
                      <AdminButton variant="secondary" onClick={() => openStats(player)} aria-label="View stats">
                        <BarChart3 size={15} />
                      </AdminButton>
                      {!isTrainerView && (
                        <>
                          <AdminButton variant="secondary" onClick={() => openEdit(player)} aria-label="Edit player">
                            <Edit3 size={15} />
                          </AdminButton>
                          <AdminButton variant="danger" onClick={() => removePlayer(player)} aria-label="Delete player">
                            <Trash2 size={15} />
                          </AdminButton>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && !players.length && <EmptyState>No player accounts yet.</EmptyState>}
          {!loading && <div className="admin-pagination" aria-label="Players pagination">
            <button
              type="button"
              className="admin-pagination-button"
              aria-label="Previous players page"
              disabled={playersPage <= 1}
              onClick={() => setPlayersPage((current) => Math.max(1, current - 1))}
            >
              <ChevronLeft size={17} />
            </button>
            <span>Page {playersPage} of {totalPlayersPages}</span>
            <button
              type="button"
              className="admin-pagination-button"
              aria-label="Next players page"
              disabled={playersPage >= totalPlayersPages}
              onClick={() => setPlayersPage((current) => Math.min(totalPlayersPages, current + 1))}
            >
              <ChevronRight size={17} />
            </button>
          </div>}
        </div>
      </AdminCard>

      <AdminModal open={createModal} title="Create Player" onClose={() => setCreateModal(false)}>
        <form className="admin-form admin-form-grid" onSubmit={createPlayer}>
          <AdminField label="Full Name">
            <AdminInput required value={createForm.name} onChange={(event) => setCreateForm((current) => ({ ...current, name: event.target.value }))} />
          </AdminField>
          <AdminField label="Email">
            <AdminInput required type="email" value={createForm.email} onChange={(event) => setCreateForm((current) => ({ ...current, email: event.target.value }))} />
          </AdminField>
          <AdminField label="Password">
            <AdminInput required type="password" minLength="6" value={createForm.password} onChange={(event) => setCreateForm((current) => ({ ...current, password: event.target.value }))} />
          </AdminField>
          <AdminField label="Position">
            <AdminSelect value={createForm.position} onChange={(event) => setCreateForm((current) => ({ ...current, position: event.target.value }))}>
              {positions.map((position) => <option key={position}>{position}</option>)}
            </AdminSelect>
          </AdminField>
          <AdminField label="Jersey">
            <AdminInput type="number" value={createForm.jersey_number} onChange={(event) => setCreateForm((current) => ({ ...current, jersey_number: event.target.value }))} />
          </AdminField>
          <AdminField label="Team">
            <AdminSelect value={createForm.team_id} onChange={(event) => setCreateForm((current) => ({ ...current, team_id: event.target.value }))}>
              <option value="">No team yet</option>
              {teams.map((team) => <option key={team.id} value={team.id}>{team.team_name}</option>)}
            </AdminSelect>
          </AdminField>
          <div className="admin-form-actions admin-form-span">
            <AdminButton type="button" variant="secondary" onClick={() => setCreateModal(false)}>Cancel</AdminButton>
            <AdminButton type="submit">Create Player</AdminButton>
          </div>
        </form>
      </AdminModal>

      <AdminModal open={editModal} title="Edit Player" onClose={() => setEditModal(false)}>
        {editForm && (
          <form className="admin-form admin-form-grid" onSubmit={savePlayer}>
            <AdminField label="Full Name">
              <AdminInput required value={editForm.name} onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))} />
            </AdminField>
            <AdminField label="Email">
              <AdminInput required type="email" value={editForm.email} onChange={(event) => setEditForm((current) => ({ ...current, email: event.target.value }))} />
            </AdminField>
            <AdminField label="Position">
              <AdminSelect value={editForm.position} onChange={(event) => setEditForm((current) => ({ ...current, position: event.target.value }))}>
                {positions.map((position) => <option key={position}>{position}</option>)}
              </AdminSelect>
            </AdminField>
            <AdminField label="Jersey">
              <AdminInput type="number" value={editForm.jersey_number} onChange={(event) => setEditForm((current) => ({ ...current, jersey_number: event.target.value }))} />
            </AdminField>
            <label className="admin-check-field admin-form-span">
              <input
                type="checkbox"
                checked={Boolean(editForm.is_active)}
                onChange={(event) => setEditForm((current) => ({ ...current, is_active: event.target.checked }))}
              />
              Active account
            </label>
            <div className="admin-form-actions admin-form-span">
              <AdminButton type="button" variant="secondary" onClick={() => setEditModal(false)}>Cancel</AdminButton>
              <AdminButton type="submit">Save Player</AdminButton>
            </div>
          </form>
        )}
      </AdminModal>

    </AdminLayout>
  )
}

export default AdminPlayers
