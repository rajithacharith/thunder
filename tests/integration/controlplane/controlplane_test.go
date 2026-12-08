// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

// Package controlplane tests the Control Plane binary (cmd/cpserver): what it does differently from
// the all-in-one server. It keeps only projects and the registry of the runtimes it knows about, and
// serves no runtime traffic. It runs only under make test_integration_cp, which swaps that binary into
// the distribution and trusts the suite's own identity provider for management tokens.
package controlplane

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"testing"
	"time"

	"github.com/stretchr/testify/suite"

	"github.com/thunder-id/thunderid/tests/integration/testutils"
)

type ControlPlaneTestSuite struct {
	suite.Suite
}

func TestControlPlaneTestSuite(t *testing.T) {
	suite.Run(t, new(ControlPlaneTestSuite))
}

// unique returns a name no other run of the suite uses.
func unique(prefix string) string {
	return fmt.Sprintf("%s-%d", prefix, time.Now().UnixNano())
}

// send sends a request with the given client and returns the status and body.
func (ts *ControlPlaneTestSuite) send(client *http.Client, method, path, contentType string,
	body []byte) (int, []byte) {
	ts.T().Helper()
	req, err := http.NewRequest(method, testutils.TestServerURL+path, bytes.NewReader(body))
	ts.Require().NoError(err)
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	resp, err := client.Do(req)
	ts.Require().NoError(err)
	defer func() { _ = resp.Body.Close() }()
	raw, err := io.ReadAll(resp.Body)
	ts.Require().NoError(err)
	return resp.StatusCode, raw
}

// call sends a JSON request as the administrator and decodes a successful answer into out.
func (ts *ControlPlaneTestSuite) call(method, path string, in, out any) (int, []byte) {
	ts.T().Helper()
	var body []byte
	if in != nil {
		encoded, err := json.Marshal(in)
		ts.Require().NoError(err)
		body = encoded
	}
	status, raw := ts.send(testutils.GetHTTPClient(), method, path, "application/json", body)
	if out != nil && status < http.StatusBadRequest {
		ts.Require().NoError(json.Unmarshal(raw, out), string(raw))
	}
	return status, raw
}

// A Control Plane serves no runtime traffic: the OAuth2 and flow execution endpoints a data plane
// answers are not there.
func (ts *ControlPlaneTestSuite) TestRuntimeEndpointsAreNotServed() {
	for _, path := range []string{"/oauth2/token", "/oauth2/authorize", "/flow/execute"} {
		status, _ := ts.send(testutils.GetHTTPClient(), http.MethodPost, path,
			"application/x-www-form-urlencoded", []byte("grant_type=client_credentials"))
		ts.Equal(http.StatusNotFound, status, path)
	}
}

// What a runtime owns is administered on the runtime, so a Control Plane has none of those APIs.
func (ts *ControlPlaneTestSuite) TestResourceAPIsAreNotServed() {
	for _, path := range []string{
		"/applications", "/agents", "/users", "/groups", "/roles", "/flows", "/connections",
		"/organization-units", "/resource-servers", "/design/themes", "/user-types", "/agent-types",
		"/configuration-versions", "/export",
	} {
		status, _ := ts.call(http.MethodGet, path, nil, nil)
		ts.Equal(http.StatusNotFound, status, path)
	}
}

// A Control Plane holds the registry of its runtimes: one is registered, read, listed, changed and
// removed, and its key is returned only by the registration.
func (ts *ControlPlaneTestSuite) TestAGatewayIsRegisteredReadChangedAndRemoved() {
	name := unique("cp-registry")
	baseURL := fmt.Sprintf("https://%s.example.com", name)
	var registered struct {
		ID  string `json:"id"`
		Key string `json:"key"`
	}
	status, raw := ts.call(http.MethodPost, "/gateways", map[string]any{"name": name, "baseUrl": baseURL}, &registered)
	ts.Require().Equal(http.StatusCreated, status, string(raw))
	ts.NotEmpty(registered.Key, "the registration returns the key once")
	ts.T().Cleanup(func() { _, _ = ts.call(http.MethodDelete, "/gateways/"+registered.ID, nil, nil) })

	var read struct {
		Name    string `json:"name"`
		BaseURL string `json:"baseUrl"`
		Key     string `json:"key"`
	}
	status, raw = ts.call(http.MethodGet, "/gateways/"+registered.ID, nil, &read)
	ts.Require().Equal(http.StatusOK, status, string(raw))
	ts.Equal(name, read.Name)
	ts.Equal(baseURL, read.BaseURL)
	ts.Empty(read.Key, "a read never returns the key")

	var listed []struct {
		ID string `json:"id"`
	}
	status, raw = ts.call(http.MethodGet, "/gateways", nil, &listed)
	ts.Require().Equal(http.StatusOK, status, string(raw))
	found := false
	for _, entry := range listed {
		found = found || entry.ID == registered.ID
	}
	ts.True(found, "the registered gateway is listed")

	renamed := unique("cp-registry-renamed")
	status, raw = ts.call(http.MethodPut, "/gateways/"+registered.ID, map[string]any{"name": renamed}, nil)
	ts.Require().Equal(http.StatusOK, status, string(raw))

	status, raw = ts.call(http.MethodPost, "/gateways",
		map[string]any{"name": unique("cp-registry-again"), "baseUrl": baseURL}, nil)
	ts.Equal(http.StatusConflict, status, "a gateway registers once: %s", raw)

	status, raw = ts.call(http.MethodDelete, "/gateways/"+registered.ID, nil, nil)
	ts.Require().Equal(http.StatusNoContent, status, string(raw))
	status, _ = ts.call(http.MethodGet, "/gateways/"+registered.ID, nil, nil)
	ts.Equal(http.StatusNotFound, status)
}

// A token from the trusted issuer is accepted only when it carries the system scope.
func (ts *ControlPlaneTestSuite) TestATokenWithoutTheSystemScopeIsRefused() {
	unscoped := os.Getenv(testutils.UnscopedTokenEnv)
	ts.Require().NotEmpty(unscoped, "the harness exports a token without the system scope")

	status, _ := ts.send(testutils.GetHTTPClientWithToken(unscoped), http.MethodGet, "/projects", "", nil)
	ts.Equal(http.StatusForbidden, status)

	status, _ = ts.call(http.MethodGet, "/projects", nil, nil)
	ts.Equal(http.StatusOK, status, "the scoped token was refused too")
}

// A token naming the trusted issuer but signed with another key is refused: the issuer's JWKS is
// what decides.
func (ts *ControlPlaneTestSuite) TestATokenTheTrustedIssuerDidNotSignIsRefused() {
	forger, err := testutils.NewMockOIDCServer("", "")
	ts.Require().NoError(err)
	defer func() { _ = forger.Stop() }()
	now := time.Now()
	forged, err := forger.SignJWT(map[string]interface{}{"typ": "at+jwt"}, map[string]interface{}{
		"iss":   fmt.Sprintf("http://localhost:%d", testutils.TrustedIssuerPort),
		"aud":   testutils.TrustedIssuerAudience,
		"sub":   "control-plane-admin",
		"scope": "system",
		"iat":   now.Unix(),
		"exp":   now.Add(time.Hour).Unix(),
	})
	ts.Require().NoError(err)

	status, _ := ts.send(testutils.GetHTTPClientWithToken(forged), http.MethodGet, "/projects", "", nil)
	ts.Equal(http.StatusUnauthorized, status)
}
