import { defineCheck } from 'orca/testing'

// Do not enumerate the developer's real sessions during render checks.
export default defineCheck({
  fresh: {
    requests: {
      'trails.list': {
        sessions: [
          {
            id: 'fixture',
            title: 'Check the example release',
            agent: 'demo',
            project: 'Sample',
            workspace: 'main',
            workspaceId: 'sample',
            updatedAt: 1700000000000,
            state: 'working',
            last: '',
          },
        ],
        warnings: [],
        trail: { pins: [], links: [], visits: [] },
      },
    },
  },
})
