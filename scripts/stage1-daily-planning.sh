#!/bin/bash

##############################################################################
# STAGE 1: Daily Ticket Planning Automation
# Trigger: Daily at 09:00 UTC
# Purpose: Pick up to TICKET_MANAGER_SPEED tickets per day (default 1), post one
#          plan per ticket, wait for a separate approval on each
##############################################################################

set -e

# Configuration (passed from automation parameters)
OWNER="${OWNER:-}"
REPO="${REPO:-}"
QUERY_FILTER="${QUERY_FILTER:-is:open label:ready-to-plan}"
DRY_RUN="${DRY_RUN:-false}"
# Max new tickets per run per day (UTC days). Same setting as the skill and the Copilot extension.
SPEED="${TICKET_MANAGER_SPEED:-1}"
MAX_SPEED=10

if [ -z "$OWNER" ] || [ -z "$REPO" ]; then
    echo "ERROR: OWNER and REPO must be provided"
    exit 1
fi
if ! [[ "$SPEED" =~ ^[0-9]+$ ]] || [ "$SPEED" -lt 1 ] || [ "$SPEED" -gt "$MAX_SPEED" ]; then
    echo "ERROR: Invalid speed \"$SPEED\": TICKET_MANAGER_SPEED must be a whole number from 1 to $MAX_SPEED."
    exit 1
fi

echo "🤖 [Stage 1] Daily Ticket Planning Automation"
echo "   Repository: $OWNER/$REPO"
echo "   Query Filter: $QUERY_FILTER"
echo "   Speed: $SPEED ticket(s) per day (UTC)"
echo ""

# Step 1: Count tickets already picked today: awaiting-plan-approval added on today's UTC date.
TODAY="$(date -u +%Y-%m-%d)"
PICKED_TODAY=0
for n in $(gh issue list --repo "$OWNER/$REPO" --state all --search "updated:>=$TODAY" \
    --limit 100 --json number --jq '.[].number'); do
    hits=$(gh api --paginate "repos/$OWNER/$REPO/issues/$n/events?per_page=100" \
        --jq ".[] | select(.event == \"labeled\" and .label.name == \"awaiting-plan-approval\" and (.created_at | startswith(\"$TODAY\"))) | .id")
    if [ -n "$hits" ]; then PICKED_TODAY=$((PICKED_TODAY + 1)); fi
done
REMAINING=$((SPEED - PICKED_TODAY))
if [ "$REMAINING" -le 0 ]; then
    echo "⏸️  daily speed limit reached ($PICKED_TODAY/$SPEED)"
    exit 0
fi

# Step 2: Query GitHub for up to REMAINING tickets that are not already in progress
echo "📋 Querying for tickets matching filter..."
TICKETS=$(gh issue list \
    --repo "$OWNER/$REPO" \
    --search "$QUERY_FILTER" \
    --json number,labels \
    --limit 50 \
    --jq '.[] | select([.labels[].name] | any(. == "awaiting-plan-approval" or . == "plan-approved" or . == "test-pr-created" or . == "impl-pr-created" or . == "deployed") | not) | .number' \
    | head -n "$REMAINING" || echo "")

if [ -z "$TICKETS" ]; then
    echo "❌ No tickets found matching filter"
    echo "speed: picked 0 of $SPEED ($PICKED_TODAY already picked today)"
    exit 0
fi

# Step 3: Generate implementation plan using Claude
# In production, this would call the Claude API
# For now, we'll create a template
PLAN=$(cat <<'EOF'
## Implementation Plan

### Objective
Address the requirements stated in this ticket.

### Approach
1. **Analysis Phase**
   - Understand requirements and acceptance criteria
   - Identify dependencies and blockers
   
2. **Design Phase**
   - Design solution architecture
   - Plan code changes and structure
   
3. **Implementation Phase**
   - Write implementation code
   - Add comprehensive tests
   - Update documentation
   
4. **Review Phase**
   - Code review with maintainers
   - Address feedback
   - Merge when approved

### Technical Details
- Files to modify: (Will be determined during implementation)
- Dependencies: (Will be identified during analysis)
- Testing strategy: Unit + Integration + E2E scenarios

### Estimated Timeline
- Planning & Design: 1-2 hours
- Implementation: 4-8 hours  
- Testing & Review: 2-4 hours

---

**Status**: Awaiting approval

To approve, reply with a comment containing: `approved`

You can also discuss improvements to this plan before approving.
EOF
)

PICKED=0
for ISSUE_NUMBER in $TICKETS; do
    ISSUE_TITLE=$(gh issue view "$ISSUE_NUMBER" --repo "$OWNER/$REPO" --json title --jq .title)
    echo "✅ Found ticket: #$ISSUE_NUMBER - $ISSUE_TITLE"

    # Skip tickets that already have a plan comment (avoid duplicates)
    EXISTING_PLAN=$(gh issue view "$ISSUE_NUMBER" \
        --repo "$OWNER/$REPO" \
        --json comments \
        --jq '.comments[] | select(.body | contains("## Implementation Plan")) | .id' | head -1)
    if [ -n "$EXISTING_PLAN" ]; then
        echo "⚠️  Plan already exists for #$ISSUE_NUMBER. Skipping."
        continue
    fi

    if [ "$DRY_RUN" = "true" ]; then
        echo "🔍 DRY RUN MODE - Would post the plan on #$ISSUE_NUMBER"
        PICKED=$((PICKED + 1))
        continue
    fi

    # Post the plan as its own comment; each ticket needs its own "approved" comment
    echo "📝 Posting implementation plan on #$ISSUE_NUMBER..."
    gh issue comment "$ISSUE_NUMBER" --repo "$OWNER/$REPO" --body "$PLAN"

    echo "🏷️  Adding awaiting-plan-approval label..."
    gh issue edit "$ISSUE_NUMBER" \
        --repo "$OWNER/$REPO" \
        --add-label "awaiting-plan-approval" \
        --remove-label "ready-to-plan" 2>/dev/null || true
    PICKED=$((PICKED + 1))
done

echo ""
echo "✅ Stage 1 Complete!"
echo "   - One plan posted per picked ticket"
echo "   - Each ticket waits for its own approval (comment: 'approved')"
echo "speed: picked $PICKED of $SPEED ($PICKED_TODAY already picked today)"
