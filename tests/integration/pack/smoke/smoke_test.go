// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

package smoke

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/suite"

	"github.com/thunder-id/thunderid/tests/integration/pack/packtest"
	"github.com/thunder-id/thunderid/tests/integration/testutils"
)

type SmokeTestSuite struct {
	packtest.Suite
}

func TestSmokeTestSuite(t *testing.T) {
	suite.Run(t, new(SmokeTestSuite))
}

func (ts *SmokeTestSuite) TestEveryPlaneAnswers() {
	for name, baseURL := range map[string]string{
		"data plane":    testutils.PackDPURL(),
		"control plane": testutils.PackCPURL(),
	} {
		status, raw := ts.Call(testutils.PackAnonymous(baseURL), http.MethodGet, "/health/liveness", nil, nil)
		ts.Equal(http.StatusOK, status, "%s: %s", name, raw)
	}
}

func (ts *SmokeTestSuite) TestEachPlaneAcceptsItsOwnToken() {
	status, raw := ts.Call(ts.CP, http.MethodGet, "/projects", nil, nil)
	ts.Equal(http.StatusOK, status, "the control plane refused the operator's token: %s", raw)

	status, raw = ts.Call(ts.DP, http.MethodGet, "/applications", nil, nil)
	ts.Equal(http.StatusOK, status, "the data plane refused the Admin Console token: %s", raw)

	// The control plane trusts the data plane's tokens only when they are issued for it. The Admin
	// Console's token carries the system scope but not the control plane's audience, so the control
	// plane refuses it, while the data plane accepts it.
	dpToken, err := testutils.PackDPToken()
	ts.Require().NoError(err)
	status, _, err = testutils.PackAnonymous(testutils.PackCPURL()).DoWithHeaders(http.MethodGet, "/projects", nil, nil,
		map[string]string{"Authorization": "Bearer " + dpToken})
	ts.Require().NoError(err)
	ts.Equal(http.StatusUnauthorized, status, "the control plane accepted a token issued for the data plane")

	status, _ = ts.Call(testutils.PackAnonymous(testutils.PackCPURL()), http.MethodGet, "/projects", nil, nil)
	ts.Equal(http.StatusUnauthorized, status, "the control plane answered a request without a token")
}

// The control plane keeps the default project and the registry of the runtime, and none of the resources a
// runtime owns.
func (ts *SmokeTestSuite) TestTheControlPlaneKeepsOnlyProjectsAndRuntimes() {
	var projects struct {
		Projects []struct {
			ID string `json:"id"`
		} `json:"projects"`
	}
	status, raw := ts.Call(ts.CP, http.MethodGet, "/projects", nil, &projects)
	ts.Require().Equal(http.StatusOK, status, string(raw))
	ids := make([]string, 0, len(projects.Projects))
	for _, project := range projects.Projects {
		ids = append(ids, project.ID)
	}
	ts.Contains(ids, packtest.DefaultProjectID, "the default project is created at setup")

	var gateways []struct {
		Name string `json:"name"`
	}
	status, raw = ts.Call(ts.CP, http.MethodGet, "/gateways", nil, &gateways)
	ts.Require().Equal(http.StatusOK, status, string(raw))
	names := make([]string, 0, len(gateways))
	for _, gateway := range gateways {
		names = append(names, gateway.Name)
	}
	ts.Contains(names, testutils.PackGatewayName, "the managed data plane is registered at setup")

	for _, path := range []string{"/applications", "/users", "/flows", "/connections", "/organization-units"} {
		status, _ = ts.Call(ts.CP, http.MethodGet, path, nil, nil)
		ts.Equal(http.StatusNotFound, status, "the control plane serves "+path)
	}
}

// A write on the control plane leaves what the data plane holds editable: nothing is deployed to it, so
// nothing on it is read only.
func (ts *SmokeTestSuite) TestAWriteOnTheControlPlaneLeavesTheDataPlaneEditable() {
	handle := packtest.Unique("pack-smoke")
	var created struct {
		ID string `json:"id"`
	}
	status, raw := ts.Call(ts.CP, http.MethodPost, "/projects",
		map[string]any{"handle": handle, "displayName": "Pack smoke"}, &created)
	ts.Require().Equal(http.StatusCreated, status, string(raw))
	ts.T().Cleanup(func() { ts.Call(ts.CP, http.MethodDelete, "/projects/"+created.ID, nil, nil) })

	var flows struct {
		Flows []struct {
			ID         string `json:"id"`
			IsReadOnly bool   `json:"isReadOnly"`
		} `json:"flows"`
	}
	status, raw = ts.Call(ts.DP, http.MethodGet, "/flows?limit=100", nil, &flows)
	ts.Require().Equal(http.StatusOK, status, string(raw))
	ts.NotEmpty(flows.Flows)
	for _, flow := range flows.Flows {
		ts.False(flow.IsReadOnly, "the flow %s on the data plane is read only", flow.ID)
	}

	name := packtest.Unique("pack-smoke-group")
	var group struct {
		ID string `json:"id"`
	}
	status, raw = ts.Call(ts.DP, http.MethodPost, "/groups",
		map[string]any{"name": name, "ouId": packtest.DefaultOUID}, &group)
	ts.Require().Equal(http.StatusCreated, status, string(raw))
	ts.T().Cleanup(func() { ts.Call(ts.DP, http.MethodDelete, "/groups/"+group.ID, nil, nil) })
	status, raw = ts.Call(ts.DP, http.MethodPut, "/groups/"+group.ID,
		map[string]any{"name": name + "-renamed", "ouId": packtest.DefaultOUID}, nil)
	ts.Equal(http.StatusOK, status, "a group on the data plane can be edited: %s", raw)
}
