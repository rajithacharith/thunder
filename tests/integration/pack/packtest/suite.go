// Copyright 2026 The ThunderID Authors
// SPDX-License-Identifier: Apache-2.0

// Package packtest holds what the suites that run against the quickstart pack share: a base suite
// with a client for the Control Plane and one for the Data Plane.
package packtest

import (
	"fmt"
	"time"

	"github.com/stretchr/testify/suite"

	"github.com/thunder-id/thunderid/tests/integration/testutils"
)

const (
	// DefaultOUID is the organization unit the pack bootstraps on the Data Plane.
	DefaultOUID = "01900000-0000-7000-8000-000000000001"
	// DefaultProjectID is the project the pack bootstraps on the Control Plane, and that the Data
	// Plane's default flows, themes and the console applications are in.
	DefaultProjectID = "01900000-0000-7000-8000-000000000002"
)

// Suite is the base of the suites that run against both planes of the pack. Embed it in a suite and run
// that with suite.Run.
type Suite struct {
	suite.Suite
	CP *testutils.PackPlane
	DP *testutils.PackPlane
}

// SetupSuite gives the suite a client for each plane.
func (s *Suite) SetupSuite() {
	s.Require().True(testutils.IsPackRun(), "the pack suite runs through make test_integration_pack")
	s.CP = testutils.PackCP()
	s.DP = testutils.PackDP()
}

// Unique returns a name no other test, and no earlier run of this one, has used.
func Unique(prefix string) string {
	return fmt.Sprintf("%s-%d", prefix, time.Now().UnixNano())
}

// Call sends a request to a plane and fails the test when it cannot be sent.
func (s *Suite) Call(plane *testutils.PackPlane, method, path string, in, out any) (int, []byte) {
	s.T().Helper()
	status, raw, err := plane.Do(method, path, in, out)
	s.Require().NoError(err, "%s %s", method, path)
	return status, raw
}
