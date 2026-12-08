// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

package controlplane

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/thunder-id/thunderid/tests/integration/testutils"
)

// The Control Plane writes an audit line for each gateway it registers, changes and removes, with the
// administrator the trusted issuer's token names as the actor and the gateway as the target. A failed
// removal keeps the gateway ID the caller sent and has no subject. Neither the gateway's name, address
// nor key is recorded.
func (ts *ControlPlaneTestSuite) TestGatewayChangesAreAudited() {
	ts.Require().NoError(testutils.RestartServer(), "the Control Plane must restart so its output is captured")
	reader := testutils.NewAuditLogReader()
	ts.Require().NoError(reader.Reset())

	name := unique("cp-audit-gateway")
	baseURL := fmt.Sprintf("https://%s.example.com", name)
	var registered struct {
		ID  string `json:"id"`
		Key string `json:"key"`
	}
	status, raw := ts.call(http.MethodPost, "/gateways", map[string]any{"name": name, "baseUrl": baseURL}, &registered)
	ts.Require().Equal(http.StatusCreated, status, string(raw))
	gatewayID := registered.ID
	ts.T().Cleanup(func() { _, _ = ts.call(http.MethodDelete, "/gateways/"+gatewayID, nil, nil) })

	renamed := unique("cp-audit-renamed")
	status, raw = ts.call(http.MethodPut, "/gateways/"+gatewayID, map[string]any{"name": renamed}, nil)
	ts.Require().Equal(http.StatusOK, status, string(raw))
	status, raw = ts.call(http.MethodDelete, "/gateways/"+gatewayID, nil, nil)
	ts.Require().Equal(http.StatusNoContent, status, string(raw))
	status, raw = ts.call(http.MethodDelete, "/gateways/"+gatewayID, nil, nil)
	ts.Require().Equal(http.StatusNotFound, status, string(raw))

	admin := testutils.AuditRef{Type: "user", ID: testutils.TrustedIssuerAdminSubject}
	succeeded := map[string]string{"result": "succeeded"}
	notFound := map[string]string{"result": "failed", "reason": "gtw_1002"}
	for _, tc := range []struct {
		event   string
		subject bool
		outcome map[string]string
	}{
		{"gateway.create", true, succeeded},
		{"gateway.update", true, succeeded},
		{"gateway.delete", true, succeeded},
		{"gateway.delete", false, notFound},
	} {
		label := tc.event + " " + tc.outcome["result"]
		gatewayRef := testutils.AuditRef{Type: "gateway", ID: gatewayID}
		line, err := reader.Await(func(line testutils.AuditLine) bool {
			return line.Event == tc.event && line.Target == gatewayRef && line.Actor == admin &&
				line.Outcome["result"] == tc.outcome["result"]
		})
		ts.Require().NoError(err, label)
		if tc.subject {
			ts.Equal(gatewayRef, line.Subject, label)
		} else {
			ts.Equal(testutils.AuditRef{}, line.Subject, "%s: a failed attempt may name no gateway", label)
		}
		ts.Equal(tc.outcome, line.Outcome, label)
		ts.Equal(strings.TrimPrefix(tc.event, "gateway."), line.Action, label)
		if registered.Key != "" {
			ts.NotContains(line.Raw, registered.Key, "the gateway's key is never recorded")
		}
		ts.NotContains(line.Raw, baseURL, "the gateway's address is not recorded")
		ts.NotContains(line.Raw, name, "the gateway's registered name is not recorded")
		ts.NotContains(line.Raw, renamed, "the gateway's new name is not recorded")
	}
}
