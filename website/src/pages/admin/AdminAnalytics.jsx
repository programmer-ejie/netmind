import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, ClipboardCheck, PieChart, Swords, Trophy, Users } from 'lucide-react'
import AdminLayout, {
  AdminCard,
  AdminField,
  AdminSelect,
  EmptyState,
  GraphValueHelp,
  StatCard,
  StatusBadge,
  ValueHelp,
  formatDate,
  getName,
  moneylessNumber,
} from './AdminLayout'
import { listResource, readSavedUser } from '../../lib/api'

const metricOptions = [
  { value: 'positive_results', label: 'Positive Results' },
  { value: 'errors', label: 'Errors' },
  { value: 'total_logs', label: 'Total Logs' },
]
const practiceMetricOptions = [
  { value: 'highest_jump', label: 'Jump (ft)' },
  { value: 'avg_heart_rate', label: 'Heart rate (bpm)' },
  { value: 'speed', label: 'Speed (km/h)' },
  { value: 'spike_rating', label: 'Spike rating (out of 5)' },
  { value: 'receive_rating', label: 'Receiving rating (out of 5)' },
  { value: 'block_rating', label: 'Blocking rating (out of 5)' },
  { value: 'serve_rating', label: 'Serve rating (out of 5)' },
]
const measurementMetric = (log) => String(log.notes || '').match(/metric:\s*([a-z_]+)/i)?.[1] || ''
const isStaffMeasurement = (log) => /^(Performance record|Trainer attendance input|Sample data \(synthetic; not measured\))\n/i.test(String(log.notes || ''))

const goodResults = new Set(['kill', 'ace', 'perfect', 'assist', 'stuff'])
const actualMatchTypes = ['league', 'tournament', 'playoff']
const chartColors = ['#12aabd', '#ff6692', '#36c76c', '#ffb900', '#635bff', '#2f4050']
const ANALYTICS_TABLE_ROWS_PER_PAGE = 5
const statLineMetrics = [
  { key: 'kill', label: 'Kills' },
  { key: 'ace', label: 'Aces' },
  { key: 'stuff', label: 'Blocks' },
  { key: 'assist', label: 'Assists' },
  { key: 'perfect', label: 'Passes' },
  { key: 'error', label: 'Errors' },
]

const normalizeSessionType = (value = '') => String(value).toLowerCase()
const isPracticeSession = (value) => ['practice', 'training', 'drill', 'friendly'].includes(normalizeSessionType(value))
const isActualSession = (value) => ['match', 'game', 'actual', 'league', 'tournament', 'playoff'].includes(normalizeSessionType(value))
const pct = (value, total) => (total ? Math.round((Number(value || 0) / total) * 100) : 0)
const sumLogValues = (logs) => logs.length
const listAllResource = async (resource, params = {}) => {
  const limit = params.limit || 100
  const rows = []
  let page = 1

  while (true) {
    const pageRows = await listResource(resource, { ...params, limit, page })
    rows.push(...pageRows)

    if (pageRows.length < limit) break
    page += 1
  }

  return rows
}
const isScoreComplete = (score) => (
  score?.team_score !== null && score?.team_score !== undefined
  && score?.opponent_score !== null && score?.opponent_score !== undefined
)

const buildSetResultsForMatch = (match, scores, perspectiveTeam = null, teams = []) => {
  const isPrimaryTeam = !perspectiveTeam || String(match.team_id) === String(perspectiveTeam.id)
  const isOpponentTeam = perspectiveTeam && match.opponent_name === perspectiveTeam.team_name

  if (perspectiveTeam && !isPrimaryTeam && !isOpponentTeam) return []

  const readTeamScore = (score) => Number(isOpponentTeam ? score.opponent_score : score.team_score)
  const readOpponentScore = (score) => Number(isOpponentTeam ? score.team_score : score.opponent_score)
  const resultForPerspective = (score) => {
    if (!isScoreComplete(score)) return null

    const teamScore = readTeamScore(score)
    const opponentScore = readOpponentScore(score)
    if (teamScore > opponentScore) return 'win'
    if (teamScore < opponentScore) return 'loss'
    return 'draw'
  }
  const orientedMatch = {
    ...match,
    team_id: perspectiveTeam?.id || match.team_id,
    opponent_name: isOpponentTeam ? getName(teams, match.team_id, `Team #${match.team_id}`) : match.opponent_name,
  }
  const completeScores = scores
    .filter(isScoreComplete)
    .sort((a, b) => Number(a.match_number || 1) - Number(b.match_number || 1))

  if (completeScores.length) {
    return completeScores.map((score) => ({
      ...orientedMatch,
      row_key: `${match.id}-${perspectiveTeam?.id || match.team_id}-${score.id || score.match_number}`,
      set_number: Number(score.match_number || 1),
      resolved_result: resultForPerspective(score),
      resolved_team_score: readTeamScore(score),
      resolved_opponent_score: readOpponentScore(score),
    }))
  }

  if (isScoreComplete(match)) {
    return [{
      ...orientedMatch,
      row_key: `${match.id}-${perspectiveTeam?.id || match.team_id}-match`,
      set_number: 1,
      resolved_result: resultForPerspective(match),
      resolved_team_score: readTeamScore(match),
      resolved_opponent_score: readOpponentScore(match),
    }]
  }

  return [{
    ...orientedMatch,
    row_key: `${match.id}-${perspectiveTeam?.id || match.team_id}-scheduled`,
    set_number: null,
    resolved_result: null,
    resolved_team_score: null,
    resolved_opponent_score: null,
  }]
}

const formatWinner = (match) => {
  if (match.resolved_result === 'win') return getName(match.allTeams || [], match.team_id, match.team_name || 'Team 1')
  if (match.resolved_result === 'loss') return match.opponent_name || 'Opponent'
  if (match.resolved_result === 'draw') return 'Draw'
  return 'Pending'
}

const formatResolvedScore = (match) => (
  match.resolved_team_score !== null && match.resolved_team_score !== undefined
    && match.resolved_opponent_score !== null && match.resolved_opponent_score !== undefined
    ? `${match.resolved_team_score} - ${match.resolved_opponent_score}`
    : '-'
)

const buildPie = (counts) => {
  const total = Object.values(counts).reduce((sum, value) => sum + Number(value || 0), 0)
  let start = 0
  const segments = Object.entries(counts)
    .filter(([, value]) => Number(value) > 0)
    .map(([label, value], index) => {
      const size = total ? (Number(value) / total) * 100 : 0
      const color = chartColors[index % chartColors.length]
      const segment = `${color} ${start}% ${start + size}%`
      start += size
      return { label, value: Number(value), color, segment }
    })

  return { total, segments }
}

const InteractivePie = ({ stats, label }) => {
  let offset = 0
  const circumference = 2 * Math.PI * 25
  return <svg className="admin-pie" viewBox="0 0 100 100" role="group" aria-label={label}>
    {stats.segments.map((segment) => {
      const portion = segment.value / stats.total
      const start = offset
      offset += portion
      return <GraphValueHelp key={segment.label} label={`${segment.label}: ${segment.value}`} description={`${segment.value} ÷ ${stats.total} total = ${(portion * 100).toFixed(1)}% of the displayed categories.`}>
        <circle cx="50" cy="50" r="25" fill="none" stroke={segment.color} strokeWidth="50" strokeDasharray={`${portion * circumference} ${circumference}`} strokeDashoffset={-start * circumference} transform="rotate(-90 50 50)" />
      </GraphValueHelp>
    })}
  </svg>
}

const LineGraph = ({ labels, series }) => {
  const width = 720
  const height = 260
  const padding = { top: 22, right: 24, bottom: 44, left: 42 }
  const innerWidth = width - padding.left - padding.right
  const innerHeight = height - padding.top - padding.bottom
  const values = series.flatMap((item) => item.values)
  const max = Math.max(...values, 1)
  const xFor = (index) => padding.left + (labels.length <= 1 ? innerWidth / 2 : (index / (labels.length - 1)) * innerWidth)
  const yFor = (value) => padding.top + innerHeight - ((Number(value) || 0) / max) * innerHeight

  return (
    <div className="admin-line-chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="group" aria-label="Team stat input line graph">
        {[0, 0.25, 0.5, 0.75, 1].map((step) => {
          const y = padding.top + innerHeight * step
          return (
            <line key={step} x1={padding.left} x2={width - padding.right} y1={y} y2={y} className="admin-line-grid" />
          )
        })}
        {labels.map((label, index) => (
          <g key={label}>
            <line x1={xFor(index)} x2={xFor(index)} y1={padding.top} y2={height - padding.bottom} className="admin-line-grid vertical" />
            <text x={xFor(index)} y={height - 16} textAnchor="middle">{label}</text>
          </g>
        ))}
        {series.map((item, index) => {
          const color = chartColors[index % chartColors.length]
          const points = item.values.map((value, valueIndex) => `${xFor(valueIndex)},${yFor(value)}`).join(' ')

          return (
            <g key={item.label}>
              <polyline points={points} fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
              {item.values.map((value, valueIndex) => (
                <GraphValueHelp key={`${item.label}-${labels[valueIndex]}`} label={`${item.label}: ${labels[valueIndex]}`} description={`Value: ${value}. Sum of saved action values for this team and result category. A missing or zero action value counts as 1; measurement and reflection records are excluded.`}>
                  <circle cx={xFor(valueIndex)} cy={yFor(value)} r="12" fill="transparent" /><circle cx={xFor(valueIndex)} cy={yFor(value)} r="5" fill={color} />
                </GraphValueHelp>
              ))}
            </g>
          )
        })}
      </svg>
      <div className="admin-line-legend">
        {series.map((item, index) => (
          <span key={item.label}>
            <i style={{ background: chartColors[index % chartColors.length] }} />
            {item.label}
          </span>
        ))}
      </div>
    </div>
  )
}

const RadarChart = ({ data, metric }) => {
  const size = 360
  const center = size / 2
  const radius = 126
  const values = data.map((item) => Number(item.value) || 0)
  const max = Math.max(...values, 1)
  const safeData = data
  const angleFor = (index) => ((Math.PI * 2) / safeData.length) * index - Math.PI / 2
  const pointFor = (index, scale = 1) => {
    const angle = angleFor(index)

    return {
      x: center + Math.cos(angle) * radius * scale,
      y: center + Math.sin(angle) * radius * scale,
    }
  }
  const polygonPoints = safeData
    .map((item, index) => {
      const scale = (Number(item.value) || 0) / max
      const point = pointFor(index, scale)
      return `${point.x},${point.y}`
    })
    .join(' ')

  return (
    <div className="admin-radar-chart" role="group" aria-label="Player comparison radar chart">
      <svg viewBox={`0 0 ${size} ${size}`} role="group" aria-label="Player comparison values">
        {[0.25, 0.5, 0.75, 1].map((scale) => (
          <polygon
            key={scale}
            points={safeData.map((_, index) => {
              const point = pointFor(index, scale)
              return `${point.x},${point.y}`
            }).join(' ')}
            className="admin-radar-grid"
          />
        ))}
        {safeData.map((item, index) => {
          const outer = pointFor(index, 1)
          const label = pointFor(index, 1.18)

          return (
            <g key={item.label}>
              <line x1={center} y1={center} x2={outer.x} y2={outer.y} className="admin-radar-axis" />
              <text x={label.x} y={label.y} textAnchor="middle" dominantBaseline="middle">
                {item.label}
              </text>
            </g>
          )
        })}
        <polygon points={polygonPoints} className="admin-radar-area" />
        {safeData.map((item, index) => {
          const scale = (Number(item.value) || 0) / max
          const point = pointFor(index, scale)

          return (
            <GraphValueHelp key={`${item.label}-point`} label={`${item.label}: ${moneylessNumber(item.value)}`} description={`${metric === 'positive_results' ? 'Count of positive match-action logs (kill, ace, perfect, assist, or stuff).' : metric === 'errors' ? 'Count of match-action logs marked as errors.' : 'Count of match-action logs.'} Radar position = this value ÷ largest displayed value (${max}). Measurement and reflection records are excluded.`}>
              <circle cx={point.x} cy={point.y} r="12" fill="transparent" /><circle cx={point.x} cy={point.y} r="5" className="admin-radar-point" />
            </GraphValueHelp>
          )
        })}
      </svg>
      <div className="admin-radar-values">
        {safeData.map((item) => (
          <span key={item.label}>
            <b>{moneylessNumber(item.value)}</b>
            {item.label}
            <ValueHelp label={`${item.label}: ${metricOptions.find((option) => option.value === metric)?.label || 'comparison'}`}>{metric === 'positive_results' ? 'Count of match-action logs with kill, ace, perfect, assist or stuff results.' : metric === 'errors' ? 'Count of match-action logs marked as errors.' : 'Count of match-action logs.'} The radar scales each value relative to the largest displayed player value; measurement and reflection records are excluded.</ValueHelp>
          </span>
        ))}
      </div>
    </div>
  )
}

const AnalyticsSkeleton = () => (
  <>
    <div className="admin-analytics-toolbar admin-analytics-hero">
      <div className="admin-dashboard-hero-copy-skeleton">
        <span className="admin-skeleton-line short" />
        <span className="admin-skeleton-line wide" />
        <span className="admin-skeleton-line" />
      </div>
      <div className="admin-analytics-controls">
        <span className="admin-skeleton-line wide" />
        <span className="admin-skeleton-line" />
      </div>
    </div>
    <div className="admin-stat-grid">
      {Array.from({ length: 4 }).map((_, index) => (
        <AdminCard className="admin-stat-card admin-stat-card-skeleton" key={`analytics-stat-skeleton-${index}`}>
          <span className="admin-skeleton-square" />
          <span className="admin-skeleton-line" />
          <strong className="admin-skeleton-line short" />
        </AdminCard>
      ))}
    </div>
    <div className="admin-grid admin-page-grid">
      {Array.from({ length: 4 }).map((_, index) => {
        const isPrimaryCard = index % 2 === 0

        return (
          <AdminCard
            className={`admin-analytics-card admin-analytics-skeleton-card ${
              isPrimaryCard
                ? 'admin-chart-card admin-analytics-primary-card'
                : 'admin-activity-card admin-analytics-side-card'
            }`}
            key={`analytics-card-skeleton-${index}`}
          >
            <div className="admin-skeleton-list admin-analytics-skeleton-header">
              <span />
              <span />
            </div>
            <div className={isPrimaryCard ? 'admin-skeleton-bars' : 'admin-analytics-side-skeleton'}>
              {isPrimaryCard
                ? Array.from({ length: 8 }).map((__, itemIndex) => <span key={`analytics-card-bar-${index}-${itemIndex}`} />)
                : Array.from({ length: 5 }).map((__, itemIndex) => <span key={`analytics-card-line-${index}-${itemIndex}`} />)}
            </div>
          </AdminCard>
        )
      })}
      <AdminCard className="admin-table-card admin-analytics-card admin-analytics-table-card admin-analytics-skeleton-card">
        <div className="admin-skeleton-list">
          {Array.from({ length: 6 }).map((_, index) => <span key={`analytics-table-line-${index}`} />)}
        </div>
      </AdminCard>
    </div>
  </>
)

const AdminAnalytics = ({ currentPath = '#coach/analytics' }) => {
  const currentUser = readSavedUser()
  const roleLabel = currentUser?.role === 'trainer' ? 'Trainer' : 'Coach'
  const roleScope = currentUser?.role === 'trainer' ? 'trainer' : 'coach'
  const [activeView, setActiveView] = useState('practice')
  const [selectedTeamId, setSelectedTeamId] = useState('')
  const [metric, setMetric] = useState('positive_results')
  const [practiceMetric, setPracticeMetric] = useState('highest_jump')
  const [winnersPage, setWinnersPage] = useState(1)
  const [rankingsPage, setRankingsPage] = useState(1)
  const [state, setState] = useState({
    players: [],
    teamMembers: [],
    teamTrainers: [],
    teams: [],
    matches: [],
    matchScores: [],
    rankings: [],
    attendance: [],
    comparisons: [],
    logs: [],
    loading: true,
    error: '',
  })

  useEffect(() => {
    let alive = true

    const load = async () => {
      try {
        const [players, teamMembers, teamTrainers, teams, matches, matchScores, rankings, attendance, comparisons, logs] = await Promise.all([
          listAllResource('players'),
          listAllResource('team-members'),
          listAllResource('team-trainers'),
          listAllResource('teams'),
          listAllResource('matches', { sortBy: 'match_date', sortDir: 'asc' }),
          listAllResource('match-scores', { sortBy: 'match_number', sortDir: 'asc' }),
          listAllResource('team-rankings'),
          listAllResource('attendance-logs'),
          listAllResource('player-comparisons'),
          listAllResource('performance-logs'),
        ])

        if (alive) setState({ players, teamMembers, teamTrainers, teams, matches, matchScores, rankings, attendance, comparisons, logs, loading: false, error: '' })
      } catch (err) {
        if (alive) setState((current) => ({ ...current, loading: false, error: err.message }))
      }
    }

    load()
    return () => {
      alive = false
    }
  }, [currentUser?.id, currentUser?.role])

  const coachTeams = useMemo(() => {
    if (currentUser?.role === 'trainer') {
      const assignedTeamIds = new Set(
        state.teamTrainers
          .filter((link) => String(link.trainer_id) === String(currentUser?.id))
          .map((link) => String(link.team_id)),
      )

      return state.teams.filter((team) => assignedTeamIds.has(String(team.id)))
    }

    return state.teams.filter((team) => String(team.coach_id) === String(currentUser?.id))
  }, [currentUser?.id, currentUser?.role, state.teamTrainers, state.teams])

  const allCoachTeamIds = useMemo(() => new Set(coachTeams.map((team) => String(team.id))), [coachTeams])

  useEffect(() => {
    if (!selectedTeamId) return
    if (coachTeams.some((team) => String(team.id) === String(selectedTeamId))) return
    setSelectedTeamId('')
  }, [coachTeams, selectedTeamId])

  const selectedTeams = useMemo(() => (
    selectedTeamId
      ? coachTeams.filter((team) => String(team.id) === String(selectedTeamId))
      : coachTeams
  ), [coachTeams, selectedTeamId])

  const coachTeamIds = useMemo(() => new Set(selectedTeams.map((team) => String(team.id))), [selectedTeams])
  const coachTeamNames = useMemo(() => new Set(selectedTeams.map((team) => team.team_name)), [selectedTeams])
  const allCoachTeamNames = useMemo(() => new Set(coachTeams.map((team) => team.team_name)), [coachTeams])

  const playerTeamIdById = useMemo(() => {
    const pairs = state.teamMembers
      .filter((member) => allCoachTeamIds.has(String(member.team_id)))
      .map((member) => [String(member.player_id), String(member.team_id)])

    return Object.fromEntries(pairs)
  }, [allCoachTeamIds, state.teamMembers])

  const allCoachPlayerIds = useMemo(() => new Set(Object.keys(playerTeamIdById)), [playerTeamIdById])

  const coachPlayerIds = useMemo(() => new Set(
    state.teamMembers
      .filter((member) => coachTeamIds.has(String(member.team_id)))
      .map((member) => String(member.player_id)),
  ), [coachTeamIds, state.teamMembers])

  const coachPlayers = useMemo(() => (
    state.players.filter((player) => coachPlayerIds.has(String(player.id)))
  ), [coachPlayerIds, state.players])

  const scopedMatches = useMemo(() => (
    state.matches.filter((match) => (
      coachTeamIds.has(String(match.team_id)) || coachTeamNames.has(match.opponent_name)
    ))
  ), [coachTeamIds, coachTeamNames, state.matches])

  const allScopedMatches = useMemo(() => (
    state.matches.filter((match) => (
      allCoachTeamIds.has(String(match.team_id)) || allCoachTeamNames.has(match.opponent_name)
    ))
  ), [allCoachTeamIds, allCoachTeamNames, state.matches])

  const scoreRowsByMatch = useMemo(() => (
    state.matchScores.reduce((acc, score) => {
      const matchId = String(score.match_id)
      acc[matchId] = [...(acc[matchId] || []), score]
      return acc
    }, {})
  ), [state.matchScores])

  const visibleMatches = useMemo(() => (
    scopedMatches.filter((match) => (
      activeView === 'practice'
        ? match.match_type === 'friendly'
        : actualMatchTypes.includes(match.match_type)
    ))
  ), [activeView, scopedMatches])

  const allVisibleMatches = useMemo(() => (
    allScopedMatches.filter((match) => (
      activeView === 'practice'
        ? match.match_type === 'friendly'
        : actualMatchTypes.includes(match.match_type)
    ))
  ), [activeView, allScopedMatches])

  const visibleSetResults = useMemo(() => (
    visibleMatches.flatMap((match) => (
      selectedTeams.flatMap((team) => buildSetResultsForMatch(match, scoreRowsByMatch[String(match.id)] || [], team, state.teams))
    ))
  ), [scoreRowsByMatch, selectedTeams, state.teams, visibleMatches])

  const visibleMatchIds = useMemo(() => new Set(visibleMatches.map((match) => String(match.id))), [visibleMatches])
  const allVisibleMatchIds = useMemo(() => new Set(allVisibleMatches.map((match) => String(match.id))), [allVisibleMatches])

  const scopedAttendance = useMemo(() => (
    state.attendance.filter((log) => (
      coachTeamIds.has(String(log.team_id)) || coachPlayerIds.has(String(log.player_id))
    ))
  ), [coachPlayerIds, coachTeamIds, state.attendance])

  const visibleAttendance = useMemo(() => (
    scopedAttendance.filter((log) => {
      if (log.match_id) return visibleMatchIds.has(String(log.match_id))
      return activeView === 'practice' ? isPracticeSession(log.session_type) : isActualSession(log.session_type)
    })
  ), [activeView, scopedAttendance, visibleMatchIds])

  const visibleLogs = useMemo(() => (
    state.logs.filter((log) => {
      if (!coachPlayerIds.has(String(log.user_id))) return false
      if (measurementMetric(log) || log.action_type === 'reflection') return false
      if (log.match_id) return visibleMatchIds.has(String(log.match_id))
      return activeView === 'practice' ? isPracticeSession(log.session_type) : isActualSession(log.session_type)
    })
  ), [activeView, coachPlayerIds, state.logs, visibleMatchIds])

  const allVisibleLogs = useMemo(() => (
    state.logs.filter((log) => {
      if (!allCoachPlayerIds.has(String(log.user_id))) return false
      if (measurementMetric(log) || log.action_type === 'reflection') return false
      if (log.match_id) return allVisibleMatchIds.has(String(log.match_id))
      return activeView === 'practice' ? isPracticeSession(log.session_type) : isActualSession(log.session_type)
    })
  ), [activeView, allCoachPlayerIds, allVisibleMatchIds, state.logs])

  const allVisibleRankings = useMemo(() => (
    state.rankings.filter((ranking) => allCoachTeamIds.has(String(ranking.team_id)))
  ), [allCoachTeamIds, state.rankings])

  const allVisibleSetResults = useMemo(() => (
    allVisibleMatches.flatMap((match) => (
      coachTeams.flatMap((team) => buildSetResultsForMatch(match, scoreRowsByMatch[String(match.id)] || [], team, state.teams))
    ))
  ), [allVisibleMatches, coachTeams, scoreRowsByMatch, state.teams])

  const comparisonData = useMemo(() => {
    if (activeView === 'practice') {
      return coachPlayers.flatMap((player) => {
        const values = state.logs.filter((log) => String(log.user_id) === String(player.id) && isPracticeSession(log.session_type) && isStaffMeasurement(log) && measurementMetric(log) === practiceMetric && log.value != null && Number.isFinite(Number(log.value)))
          .map((log) => Number(log.value) / (practiceMetric === 'highest_jump' ? 12 : 1))
          .filter((value) => !practiceMetric.endsWith('_rating') || (value >= 1 && value <= 5))
        return values.length ? [{ id: player.id, label: player.name, count: values.length, sum: values.reduce((sum, value) => sum + value, 0), value: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)) }] : []
      }).sort((a, b) => b.value - a.value)
    }
    const grouped = coachPlayers.map((player) => {
      const logs = visibleLogs.filter((log) => String(log.user_id) === String(player.id))
      const total = sumLogValues(logs)
      const positives = sumLogValues(logs.filter((log) => goodResults.has(log.result)))
      const errors = sumLogValues(logs.filter((log) => log.result === 'error'))
      const values = {
        positive_results: positives,
        errors,
        total_logs: total,
      }

      return { label: player.name, value: values[metric] || 0 }
    })

    return grouped.some((player) => player.value > 0)
      ? grouped.sort((a, b) => b.value - a.value)
      : []
  }, [activeView, coachPlayers, metric, practiceMetric, state.logs, visibleLogs])

  const attendanceStats = useMemo(() => {
    const teamPlayerIds = state.teamMembers.reduce((acc, member) => {
      const teamId = String(member.team_id)
      if (!coachTeamIds.has(teamId)) return acc

      acc[teamId] = acc[teamId] || new Set()
      acc[teamId].add(String(member.player_id))
      return acc
    }, {})
    const sessionGroups = new Map()
    const counts = visibleAttendance.reduce((acc, log) => {
      const teamId = String(log.team_id || playerTeamIdById[String(log.player_id)] || '')
      const sessionKey = [
        teamId || 'team',
        log.match_id ? `match:${log.match_id}` : `session:${log.session_date || log.created_at || 'unknown'}`,
        log.session_type || 'attendance',
      ].join(':')

      if (!sessionGroups.has(sessionKey)) {
        sessionGroups.set(sessionKey, {
          teamId,
          playerIds: new Set(),
        })
      }

      if (log.player_id) sessionGroups.get(sessionKey).playerIds.add(String(log.player_id))

      const status = log.status || 'checked in'
      acc[status] = (acc[status] || 0) + 1
      return acc
    }, {})

    let notCheckedIn = 0
    sessionGroups.forEach((group) => {
      const expectedPlayers = group.teamId && teamPlayerIds[group.teamId]
        ? teamPlayerIds[group.teamId].size
        : coachPlayerIds.size

      notCheckedIn += Math.max(0, expectedPlayers - group.playerIds.size)
    })

    if (notCheckedIn > 0) {
      counts['not checked in'] = notCheckedIn
    }

    return {
      ...buildPie(counts),
      loggedTotal: visibleAttendance.length,
      expectedTotal: visibleAttendance.length + notCheckedIn,
    }
  }, [coachPlayerIds.size, coachTeamIds, playerTeamIdById, state.teamMembers, visibleAttendance])

  const resultStats = useMemo(() => buildPie(
    visibleSetResults.reduce((acc, setResult) => {
      const key = setResult.resolved_result || 'scheduled'
      acc[key] = (acc[key] || 0) + 1
      return acc
    }, {}),
  ), [visibleSetResults])

  const resultNote = useMemo(() => {
    const wins = resultStats.segments.find((item) => item.label === 'win')?.value || 0
    const losses = resultStats.segments.find((item) => item.label === 'loss')?.value || 0
    const draws = resultStats.segments.find((item) => item.label === 'draw')?.value || 0
    const pending = resultStats.segments.find((item) => item.label === 'scheduled')?.value || 0

    if (wins > losses) return `Positive set record so far: ${wins} win${wins === 1 ? '' : 's'} against ${losses} loss${losses === 1 ? '' : 'es'}.`
    if (losses > wins) return `Needs review: ${losses} set loss${losses === 1 ? '' : 'es'} against ${wins} win${wins === 1 ? '' : 's'}.`
    if (wins || losses) return `Balanced set record: ${wins} win${wins === 1 ? '' : 's'} and ${losses} loss${losses === 1 ? '' : 'es'}.`
    if (draws) return `${draws} set draw${draws === 1 ? '' : 's'} recorded for this view.`
    if (pending) return `${pending} set${pending === 1 ? '' : 's'} waiting for final scores.`
    return 'No result trend available yet.'
  }, [resultStats.segments])

  const teamPerformance = useMemo(() => selectedTeams.map((team) => {
    const sets = visibleSetResults.filter((setResult) => String(setResult.team_id) === String(team.id))
    const wins = sets.filter((setResult) => setResult.resolved_result === 'win').length
    const losses = sets.filter((setResult) => setResult.resolved_result === 'loss').length
    const draws = sets.filter((setResult) => setResult.resolved_result === 'draw').length
    const pointsFor = sets.reduce((sum, setResult) => sum + Number(setResult.resolved_team_score || 0), 0)
    const pointsAgainst = sets.reduce((sum, setResult) => sum + Number(setResult.resolved_opponent_score || 0), 0)

    return {
      ...team,
      sets: sets.length,
      wins,
      losses,
      draws,
      winRate: pct(wins, sets.length),
      pointDiff: pointsFor - pointsAgainst,
    }
  }).sort((a, b) => b.winRate - a.winRate || b.pointDiff - a.pointDiff), [selectedTeams, visibleSetResults])

  const computedRankings = useMemo(() => (
    coachTeams
      .map((team) => {
        const sets = allVisibleSetResults.filter((setResult) => String(setResult.team_id) === String(team.id))
        const wins = sets.filter((setResult) => setResult.resolved_result === 'win').length
        const losses = sets.filter((setResult) => setResult.resolved_result === 'loss').length
        const pointsFor = sets.reduce((sum, setResult) => sum + Number(setResult.resolved_team_score || 0), 0)
        const pointsAgainst = sets.reduce((sum, setResult) => sum + Number(setResult.resolved_opponent_score || 0), 0)

        return {
          id: `computed-${team.id}`,
          team_id: team.id,
          ranking_position: 0,
          wins,
          set_wins: wins,
          points_for: pointsFor,
          losses,
          win_percentage: pct(wins, sets.length),
          point_difference: pointsFor - pointsAgainst,
          calculated_at: null,
          computed: true,
        }
      })
      .sort((a, b) => (
        Number(b.wins || 0) - Number(a.wins || 0)
        || Number(b.set_wins || 0) - Number(a.set_wins || 0)
        || Number(b.win_percentage || 0) - Number(a.win_percentage || 0)
        || Number(b.point_difference || 0) - Number(a.point_difference || 0)
      ))
      .map((ranking, index) => ({ ...ranking, ranking_position: index + 1 }))
  ), [allVisibleSetResults, coachTeams])

  const rankingRows = allVisibleRankings.length ? allVisibleRankings : computedRankings
  const sortedRankingRows = useMemo(() => (
    rankingRows
      .slice()
      .sort((a, b) => (
        Number(b.wins || 0) - Number(a.wins || 0)
        || Number(b.set_wins || 0) - Number(a.set_wins || 0)
        || Number(b.win_percentage || 0) - Number(a.win_percentage || 0)
        || Number(b.point_difference || 0) - Number(a.point_difference || 0)
        || Number(a.ranking_position || 0) - Number(b.ranking_position || 0)
      ))
  ), [rankingRows])

  const teamStatLineSeries = useMemo(() => (
    coachTeams
      .map((team) => {
        const values = statLineMetrics.map((item) => (
          allVisibleLogs
            .filter((log) => (
              String(playerTeamIdById[String(log.user_id)]) === String(team.id)
              && log.result === item.key
            ))
            .reduce((sum, log) => sum + Number(log.value || 1), 0)
        ))

        return {
          label: team.team_name,
          values,
          total: values.reduce((sum, value) => sum + value, 0),
        }
      })
      .filter((team) => team.total > 0)
      .slice(0, 6)
  ), [allVisibleLogs, coachTeams, playerTeamIdById])

  const teamStatInputTotal = teamStatLineSeries.reduce((sum, team) => sum + team.total, 0)

  const latestWinners = useMemo(() => (
    visibleSetResults
      .map((setResult) => ({ ...setResult, allTeams: selectedTeams }))
      .slice()
      .sort((a, b) => (
        new Date(b.match_date || 0) - new Date(a.match_date || 0)
        || Number(b.id) - Number(a.id)
        || Number(b.set_number || 0) - Number(a.set_number || 0)
      ))
  ), [selectedTeams, visibleSetResults])
  const totalWinnersPages = Math.max(1, Math.ceil(latestWinners.length / ANALYTICS_TABLE_ROWS_PER_PAGE))
  const visibleLatestWinners = useMemo(() => {
    const start = (winnersPage - 1) * ANALYTICS_TABLE_ROWS_PER_PAGE
    return latestWinners.slice(start, start + ANALYTICS_TABLE_ROWS_PER_PAGE)
  }, [latestWinners, winnersPage])
  const totalRankingPages = Math.max(1, Math.ceil(sortedRankingRows.length / ANALYTICS_TABLE_ROWS_PER_PAGE))
  const visibleRankingRows = useMemo(() => {
    const start = (rankingsPage - 1) * ANALYTICS_TABLE_ROWS_PER_PAGE
    return sortedRankingRows.slice(start, start + ANALYTICS_TABLE_ROWS_PER_PAGE)
  }, [rankingsPage, sortedRankingRows])

  useEffect(() => {
    setWinnersPage((current) => Math.min(Math.max(current, 1), totalWinnersPages))
  }, [totalWinnersPages])

  useEffect(() => {
    setRankingsPage((current) => Math.min(Math.max(current, 1), totalRankingPages))
  }, [totalRankingPages])

  const totals = useMemo(() => {
    const wins = visibleSetResults.filter((setResult) => setResult.resolved_result === 'win').length
    return {
      teams: selectedTeams.length,
      players: coachPlayers.length,
      sets: visibleSetResults.length,
      winRate: pct(wins, visibleSetResults.length),
    }
  }, [coachPlayers.length, selectedTeams.length, visibleSetResults])

  return (
    <AdminLayout title="Analytics" currentPath={currentPath}>
      {state.error && <div className="admin-alert">{state.error}</div>}

      {state.loading ? (
        <AnalyticsSkeleton />
      ) : (
        <>
      <div className="admin-analytics-toolbar admin-analytics-hero">
        <div>
          <h2>{activeView === 'practice' ? 'Practice Analytics' : 'Actual Match Analytics'}</h2>
          <p className="admin-muted">
            Showing performance for {selectedTeamId ? getName(coachTeams, selectedTeamId) : `all teams covered by the logged-in ${roleScope}`}.
          </p>
        </div>
        <div className="admin-analytics-controls">
          <AdminField label="Team" className="admin-compact-field">
            <AdminSelect value={selectedTeamId} onChange={(event) => setSelectedTeamId(event.target.value)}>
              <option value="">All covered teams</option>
              {coachTeams.map((team) => (
                <option key={team.id} value={team.id}>{team.team_name}</option>
              ))}
            </AdminSelect>
          </AdminField>
          <div className="admin-segmented" role="tablist" aria-label="Analytics match view">
            <button
              type="button"
              className={activeView === 'practice' ? 'active' : ''}
              onClick={() => setActiveView('practice')}
            >
              Practice
            </button>
            <button
              type="button"
              className={activeView === 'actual' ? 'active' : ''}
              onClick={() => setActiveView('actual')}
            >
              Actual
            </button>
          </div>
        </div>
      </div>

      <div className="admin-stat-grid">
        <StatCard icon={Users} label={`${roleLabel} Players`} value={moneylessNumber(totals.players)} explanation={`Number of rostered players on the selected ${roleScope} teams. Current total: ${totals.players}.`} />
        <StatCard icon={Swords} label={activeView === 'practice' ? 'Practice Sets' : 'Actual Sets'} value={moneylessNumber(totals.sets)} tone="secondary" explanation={`Count of saved set results for the selected teams and ${activeView} view. Current total: ${totals.sets}.`} />
        <StatCard icon={Trophy} label="Win Rate" value={`${totals.winRate}%`} tone="success" explanation={totals.sets ? `Won sets ÷ all selected set results × 100, rounded to a whole percent. ${visibleSetResults.filter((result) => result.resolved_result === 'win').length} wins ÷ ${totals.sets} sets = ${totals.winRate}%. Draws and pending entries are included in the total.` : 'No selected set results are available, so the display defaults to 0%.'} />
        <StatCard icon={ClipboardCheck} label="Attendance Logs" value={moneylessNumber(visibleAttendance.length)} tone="success" explanation={`Count of attendance records in the selected teams and ${activeView} view. This is a count of logs, not unique players.`} />
      </div>

      <div className="admin-grid admin-page-grid">
        <AdminCard className="admin-chart-card admin-analytics-card admin-analytics-primary-card">
          <div className="admin-card-header">
            <div>
              <h2>Player Comparison</h2>
              <p className="admin-muted">{activeView === 'practice' ? 'Average of recorded measurements for each player. Unrecorded players are omitted.' : `Match actions for players on the ${roleScope} roster.`}</p>
            </div>
            <AdminField label="Metric" className="admin-compact-field">
              <AdminSelect value={activeView === 'practice' ? practiceMetric : metric} onChange={(event) => activeView === 'practice' ? setPracticeMetric(event.target.value) : setMetric(event.target.value)}>
                {(activeView === 'practice' ? practiceMetricOptions : metricOptions).map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </AdminSelect>
            </AdminField>
          </div>
          {activeView === 'practice' && state.logs.some((log) => coachPlayerIds.has(String(log.user_id)) && isPracticeSession(log.session_type) && measurementMetric(log) === practiceMetric && String(log.notes || '').includes('Sample data (synthetic')) && <p className="admin-muted">This comparison includes synthetic sample data.</p>}
          {comparisonData.length ? activeView === 'practice' ? <div className="performance-comparison-list">{comparisonData.map((item) => <div key={item.id} className="performance-comparison-row"><span>{item.label}</span><span><strong>{item.value.toFixed(2)} {practiceMetric === 'highest_jump' ? 'ft' : practiceMetric === 'speed' ? 'km/h' : practiceMetric === 'avg_heart_rate' ? 'bpm' : '/ 5'}</strong><ValueHelp label={`${item.label}: ${practiceMetricOptions.find((option) => option.value === practiceMetric)?.label}`}>Sum of {item.count} recorded {item.count === 1 ? 'value' : 'values'} ({item.sum.toFixed(2)}) ÷ {item.count} = {item.value.toFixed(2)}. Only staff-entered practice records for this metric are included.{practiceMetric === 'highest_jump' ? ' Stored inches are divided by 12 to show feet.' : ''}</ValueHelp></span></div>)}</div> : <RadarChart data={comparisonData} metric={metric} /> : <EmptyState>No comparison data yet.</EmptyState>}
        </AdminCard>

        <AdminCard className="admin-activity-card admin-analytics-card admin-analytics-side-card">
          <div className="admin-card-header">
            <h2>Match Results <ValueHelp label="Match results">Each result counts one saved set for a selected team. The chart divides each result count by the total number of selected set results.</ValueHelp></h2>
            <StatusBadge tone="secondary">{resultStats.total} sets</StatusBadge>
          </div>
          {resultStats.total ? (
            <div className="admin-pie-wrap">
              <InteractivePie stats={resultStats} label="Match result pie chart" />
              <div className="admin-pie-legend">
                {resultStats.segments.map((item) => (
                  <span key={item.label}>
                    <i style={{ background: item.color }} />
                    {item.label}: {item.value}<ValueHelp label={`${item.label} share`}>{item.value} ÷ {resultStats.total} total set results × 100 = {(item.value / resultStats.total * 100).toFixed(1)}%.</ValueHelp>
                  </span>
                ))}
              </div>
              <div className="admin-chart-note">
                <strong>Result note</strong>
                <p>{resultNote}</p>
              </div>
            </div>
          ) : (
            <EmptyState>No match results yet.</EmptyState>
          )}
        </AdminCard>

        <AdminCard className="admin-chart-card admin-analytics-card admin-analytics-primary-card">
          <div className="admin-card-header">
            <div>
              <h2>Team Performance <ValueHelp label="Team performance inputs">Each point is the sum of entered match action values for the team and result category. Actions without a value count as one. Measurement and reflection records are excluded.</ValueHelp></h2>
              <p className="admin-muted">Inputted stat totals by team for the selected match type.</p>
            </div>
            <StatusBadge tone="secondary">{moneylessNumber(teamStatInputTotal)} inputs</StatusBadge>
          </div>
          {teamStatLineSeries.length ? (
            <LineGraph
              labels={statLineMetrics.map((item) => item.label)}
              series={teamStatLineSeries}
            />
          ) : (
            <EmptyState>No inputted team stats yet.</EmptyState>
          )}
        </AdminCard>

        <AdminCard className="admin-activity-card admin-analytics-card admin-analytics-side-card">
          <div className="admin-card-header">
            <h2>Attendance Report <ValueHelp label="Attendance report">The chart groups the selected attendance information by status. Where roster coverage is available, it accounts for expected players; otherwise it uses attendance logs.</ValueHelp></h2>
            <StatusBadge tone="secondary">
              {attendanceStats.expectedTotal ? `${attendanceStats.expectedTotal} players` : `${attendanceStats.loggedTotal} logs`}
            </StatusBadge>
          </div>
          {attendanceStats.total ? (
            <div className="admin-pie-wrap">
              <InteractivePie stats={attendanceStats} label="Attendance pie chart" />
              <div className="admin-pie-legend">
                {attendanceStats.segments.map((item) => (
                  <span key={item.label}>
                    <i style={{ background: item.color }} />
                    {item.label}: {item.value}<ValueHelp label={`${item.label} share`}>{item.value} ÷ {attendanceStats.total} displayed attendance entries × 100 = {(item.value / attendanceStats.total * 100).toFixed(1)}%. Not-checked-in entries are estimated from the team roster for each session.</ValueHelp>
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <EmptyState>No attendance logs yet.</EmptyState>
          )}
        </AdminCard>

        <AdminCard className="admin-table-card admin-analytics-card admin-analytics-table-card">
          <div className="admin-card-header">
            <div>
              <h2>{roleLabel} Team Performance</h2>
              <p className="admin-muted">Record, win rate, and point differential inside the logged-in {roleScope} scope.</p>
            </div>
            <PieChart size={21} />
          </div>
          <div className="admin-table">
            <table className="admin-native-table">
              <thead>
                <tr>
                 <th>Team</th>
                  <th>Sets <ValueHelp label="Sets">Count of saved set results for the team in the selected view.</ValueHelp></th>
                  <th>Wins <ValueHelp label="Wins">Number of selected set results won by this team.</ValueHelp></th>
                  <th>Losses <ValueHelp label="Losses">Number of selected set results lost by this team.</ValueHelp></th>
                  <th>Draws <ValueHelp label="Draws">Number of selected set results recorded as draws.</ValueHelp></th>
                  <th>Win % <ValueHelp label="Win percentage">Won sets ÷ all selected set results × 100, rounded to a whole percent. Draws are included in the total.</ValueHelp></th>
                  <th>Point Diff <ValueHelp label="Point difference">Total points scored by the team minus total points scored by opponents across the selected sets.</ValueHelp></th>
                </tr>
              </thead>
              <tbody>
                {teamPerformance.map((team) => (
                  <tr key={team.id}>
                    <td>{team.team_name}</td>
                    <td>{team.sets}<ValueHelp label={`${team.team_name}: sets`}>Count of selected set-result entries for this team: {team.sets}.</ValueHelp></td>
                    <td>{team.wins}<ValueHelp label={`${team.team_name}: wins`}>Count of selected set results marked as a win: {team.wins}.</ValueHelp></td>
                    <td>{team.losses}<ValueHelp label={`${team.team_name}: losses`}>Count of selected set results marked as a loss: {team.losses}.</ValueHelp></td>
                    <td>{team.draws}<ValueHelp label={`${team.team_name}: draws`}>Count of selected set results marked as a draw: {team.draws}.</ValueHelp></td>
                    <td>{team.winRate}%<ValueHelp label={`${team.team_name}: win rate`}>{team.sets ? `${team.wins} won sets ÷ ${team.sets} selected set results × 100 = ${team.winRate}%, rounded.` : 'No set results are available; the display defaults to 0%.'} Draws and pending entries are included in the denominator.</ValueHelp></td>
                    <td>{team.pointDiff}<ValueHelp label={`${team.team_name}: point difference`}>Sum of the team's scores minus the sum of opponent scores across the selected sets = {team.pointDiff}.</ValueHelp></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!teamPerformance.length && <EmptyState>No {roleScope} teams yet.</EmptyState>}
          </div>
        </AdminCard>

        <AdminCard className="admin-table-card admin-analytics-card admin-analytics-table-card">
          <div className="admin-card-header">
            <div>
              <h2>Latest Set Winners</h2>
              <p className="admin-muted">Winner is calculated from each saved set score.</p>
            </div>
            <Trophy size={21} />
          </div>
          <div className="admin-table">
            <table className="admin-native-table">
              <thead>
                <tr>
                  <th>Match</th>
                  <th>Date</th>
                  <th>Score <ValueHelp label="Set score">The saved score for the team and its opponent in that set.</ValueHelp></th>
                  <th>Winner <ValueHelp label="Set winner">The team with the higher saved set score. Equal scores are recorded as a draw.</ValueHelp></th>
                  {activeView === 'actual' && <th>Status</th>}
                </tr>
              </thead>
              <tbody>
                {visibleLatestWinners.map((match) => (
                  <tr key={match.row_key || match.id}>
                    <td>
                      {getName(selectedTeams, match.team_id)} vs {match.opponent_name}
                      {match.set_number ? ` - Set ${match.set_number}` : ''}
                    </td>
                    <td>{formatDate(match.match_date)}</td>
                    <td>{formatResolvedScore(match)}<ValueHelp label="Set score">Saved team and opponent scores for this set. A dash means a complete score is unavailable.</ValueHelp></td>
                    <td>{formatWinner(match)}<ValueHelp label="Set winner">Determined from the saved scores: higher score wins, equal scores draw, and an incomplete score remains pending.</ValueHelp></td>
                    {activeView === 'actual' && (
                      <td><StatusBadge tone={match.resolved_result ? 'success' : 'secondary'}>{match.resolved_result || 'pending'}</StatusBadge></td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {!latestWinners.length && <EmptyState>No matches yet.</EmptyState>}
            <div className="admin-pagination" aria-label="Latest set winners pagination">
              <button
                type="button"
                className="admin-pagination-button"
                aria-label="Previous set winners page"
                disabled={winnersPage <= 1}
                onClick={() => setWinnersPage((current) => Math.max(1, current - 1))}
              >
                <ChevronLeft size={17} />
              </button>
              <span>Page {winnersPage} of {totalWinnersPages}</span>
              <button
                type="button"
                className="admin-pagination-button"
                aria-label="Next set winners page"
                disabled={winnersPage >= totalWinnersPages}
                onClick={() => setWinnersPage((current) => Math.min(totalWinnersPages, current + 1))}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          </div>
        </AdminCard>

        <AdminCard className="admin-table-card admin-analytics-card admin-analytics-table-card admin-rankings-card">
          <div className="admin-card-header">
            <div>
              <h2>Team Rankings</h2>
              <p className="admin-muted">
                {allVisibleRankings.length ? 'Saved ranking records.' : 'Calculated from latest match scores.'}
              </p>
            </div>
          </div>
          <div className="admin-table">
            <table className="admin-native-table">
              <thead>
                <tr>
                  <th>Rank <ValueHelp label="Team rank">Saved ranking position when available; otherwise the position calculated from the team standings.</ValueHelp></th>
                  <th>Team</th>
                  <th>Wins <ValueHelp label="Ranking wins">Wins from the saved ranking, or wins counted from selected set results when calculated live.</ValueHelp></th>
                  <th>Set Wins <ValueHelp label="Set wins">Set wins from the saved ranking; live standings count won set results.</ValueHelp></th>
                  <th>Losses <ValueHelp label="Ranking losses">Losses from the saved ranking, or losses counted from selected set results when calculated live.</ValueHelp></th>
                  <th>Win % <ValueHelp label="Ranking win percentage">Stored win percentage for saved rankings. Live standings calculate wins ÷ set results × 100.</ValueHelp></th>
                  <th>Point Diff <ValueHelp label="Ranking point difference">Points scored minus points conceded in the ranking data or selected sets.</ValueHelp></th>
                  <th>Calculated <ValueHelp label="Calculation date">When a stored ranking was calculated. Live means the table was derived from currently loaded results.</ValueHelp></th>
                </tr>
              </thead>
              <tbody>
                {visibleRankingRows.map((ranking) => (
                    <tr key={ranking.id}>
                      <td>#{ranking.ranking_position}<ValueHelp label="Ranking position">{ranking.computed ? 'Position from the live ranking calculation.' : 'Position from the saved ranking record.'}</ValueHelp></td>
                      <td>{getName(coachTeams, ranking.team_id)}</td>
                      <td>{ranking.wins || 0}<ValueHelp label="Ranking wins">{ranking.computed ? 'Count of won set results in the live calculation.' : 'Wins saved in this ranking record.'}</ValueHelp></td>
                      <td>{ranking.set_wins ?? ranking.points_for ?? 0}<ValueHelp label="Ranking set wins">{ranking.set_wins == null && ranking.points_for != null ? 'Set wins were unavailable, so the display falls back to saved points for.' : ranking.computed ? 'Count of won set results in the live calculation.' : 'Set wins saved in this ranking record.'}</ValueHelp></td>
                      <td>{ranking.losses || 0}<ValueHelp label="Ranking losses">{ranking.computed ? 'Count of lost set results in the live calculation.' : 'Losses saved in this ranking record.'}</ValueHelp></td>
                      <td>{Number(ranking.win_percentage || 0).toFixed(1)}%<ValueHelp label="Ranking win percentage">{ranking.computed ? 'Won sets ÷ selected set results × 100, rounded for display.' : 'Win percentage saved in the ranking record, rounded for display.'}</ValueHelp></td>
                      <td>{ranking.point_difference || 0}<ValueHelp label="Ranking point difference">{ranking.computed ? 'Total team points minus total opponent points for selected sets.' : 'Point difference saved in the ranking record.'}</ValueHelp></td>
                      <td>{ranking.computed ? 'Live' : formatDate(ranking.calculated_at)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!rankingRows.length && <EmptyState>No team rankings yet.</EmptyState>}
            <div className="admin-pagination" aria-label="Team rankings pagination">
              <button
                type="button"
                className="admin-pagination-button"
                aria-label="Previous team rankings page"
                disabled={rankingsPage <= 1}
                onClick={() => setRankingsPage((current) => Math.max(1, current - 1))}
              >
                <ChevronLeft size={17} />
              </button>
              <span>Page {rankingsPage} of {totalRankingPages}</span>
              <button
                type="button"
                className="admin-pagination-button"
                aria-label="Next team rankings page"
                disabled={rankingsPage >= totalRankingPages}
                onClick={() => setRankingsPage((current) => Math.min(totalRankingPages, current + 1))}
              >
                <ChevronRight size={17} />
              </button>
            </div>
          </div>
        </AdminCard>
      </div>
        </>
      )}
    </AdminLayout>
  )
}

export default AdminAnalytics
